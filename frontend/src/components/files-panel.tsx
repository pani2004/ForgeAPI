import { ChevronDown, ChevronRight, Copy, Download, FolderTree, WrapText, X } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { CodeView } from "@/components/code-view"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Issue } from "@/lib/api"
import { cn } from "@/lib/utils"

type TreeNode = { name: string; path: string; children: TreeNode[]; isFile: boolean }

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [], isFile: false }
  for (const path of paths) {
    let node = root
    path.split("/").forEach((part, i, parts) => {
      const isFile = i === parts.length - 1
      let child = node.children.find((c) => c.name === part && c.isFile === isFile)
      if (!child) {
        child = { name: part, path: parts.slice(0, i + 1).join("/"), children: [], isFile }
        node.children.push(child)
      }
      node = child
    })
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => Number(a.isFile) - Number(b.isFile) || a.name.localeCompare(b.name))
      .map((n) => ({ ...n, children: sort(n.children) }))
  return sort(root.children)
}

function Tree({
  nodes, depth, selected, onSelect, flagged, collapsed, toggle,
}: {
  nodes: TreeNode[]; depth: number; selected: string | null; onSelect: (p: string) => void
  flagged: Map<string, Issue["severity"]>; collapsed: Set<string>; toggle: (p: string) => void
}) {
  return (
    <ul>
      {nodes.map((n) => {
        const pad = { paddingLeft: `${depth * 12 + 10}px` }
        if (!n.isFile) {
          const closed = collapsed.has(n.path)
          return (
            <li key={n.path}>
              <button
                type="button"
                onClick={() => toggle(n.path)}
                aria-expanded={!closed}
                style={pad}
                className="flex w-full items-center gap-1 rounded-md py-1 pr-2 text-left text-[13px] text-ink-muted hover:bg-bubble hover:text-ink"
              >
                {closed ? <ChevronRight className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
                {n.name}
              </button>
              {!closed && (
                <Tree nodes={n.children} depth={depth + 1} selected={selected} onSelect={onSelect}
                  flagged={flagged} collapsed={collapsed} toggle={toggle} />
              )}
            </li>
          )
        }
        const severity = flagged.get(n.path)
        return (
          <li key={n.path}>
            <button
              type="button"
              onClick={() => onSelect(n.path)}
              aria-current={selected === n.path ? "true" : undefined}
              style={{ paddingLeft: `${depth * 12 + 28}px` }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-[13px] hover:bg-bubble",
                selected === n.path && "bg-temper-tint text-ink hover:bg-temper-tint",
              )}
            >
              <span className="truncate">{n.name}</span>
              {severity && (
                <span className={cn("shrink-0 text-[12px]", severity === "high" ? "text-reject" : severity === "medium" ? "text-caution" : "text-ink-muted")}>
                  {severity}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function FilesPanel({
  files, issues, selected, onSelect, onClose, onDownload,
}: {
  files: Record<string, string>
  issues: Issue[]
  selected: string | null
  onSelect: (path: string) => void
  onClose: () => void
  onDownload: () => void
}) {
  const [wrap, setWrap] = useState(false)
  const [showTree, setShowTree] = useState(true)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const paths = Object.keys(files).sort()
  const pathKey = paths.join("\n")
  const tree = useMemo(() => buildTree(pathKey ? pathKey.split("\n") : []), [pathKey])
  const flagged = useMemo(() => {
    const rank = { high: 3, medium: 2, low: 1 } as const
    const map = new Map<string, Issue["severity"]>()
    for (const i of issues) {
      if (!i.file) continue
      const prev = map.get(i.file)
      if (!prev || rank[i.severity] > rank[prev]) map.set(i.file, i.severity)
    }
    return map
  }, [issues])

  // A finding can name a file that was never written; say so instead of quietly showing another file.
  const missing = selected && files[selected] === undefined ? selected : null
  const current = selected && !missing ? selected : (paths[0] ?? null)
  const content = current ? files[current] : ""
  const lineCount = content ? content.replace(/\n$/, "").split("\n").length : 0
  const fileIssues = issues.filter((i) => i.file === current)

  const toggle = (p: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })

  async function copy() {
    try {
      await navigator.clipboard.writeText(content)
      toast.success(`Copied ${current}`)
    } catch {
      toast.error("The browser blocked clipboard access. Select the code and copy it manually.")
    }
  }

  const iconButton = (label: string, onClick: () => void, icon: React.ReactNode, pressed?: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" onClick={onClick} aria-label={label} aria-pressed={pressed}
          className={cn(pressed && "bg-bubble")}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )

  return (
    <section aria-label="Project files" className="flex h-full min-h-0 flex-col bg-surface">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-rule px-2">
        {iconButton(showTree ? "Hide file tree" : "Show file tree", () => setShowTree((s) => !s), <FolderTree aria-hidden />, showTree)}
        <div className="min-w-0 flex-1 px-1">
          <div className="truncate font-mono text-[13px]">{current ?? "Waiting for the first plan step to write files"}</div>
        </div>
        {current && <span className="hidden px-1 text-[12px] text-ink-muted sm:inline">{lineCount} lines</span>}
        {iconButton(wrap ? "Turn off line wrap" : "Wrap long lines", () => setWrap((w) => !w), <WrapText aria-hidden />, wrap)}
        {current && iconButton("Copy file", () => void copy(), <Copy aria-hidden />)}
        {iconButton("Download project as .zip", onDownload, <Download aria-hidden />)}
        {iconButton("Close files", onClose, <X aria-hidden />)}
      </header>

      <div className="flex min-h-0 flex-1">
        {showTree && (
          <nav aria-label="File tree" className="w-56 shrink-0 overflow-auto border-r border-rule bg-ground/60 p-1.5">
            {paths.length ? (
              <Tree nodes={tree} depth={0} selected={current} onSelect={onSelect} flagged={flagged}
                collapsed={collapsed} toggle={toggle} />
            ) : (
              <p className="p-2 text-[13px] text-ink-muted">Files appear here as each plan step is written.</p>
            )}
          </nav>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {fileIssues.length > 0 && (
            <div className="border-b border-rule bg-caution-tint px-4 py-2 text-[13px]">
              {fileIssues.map((i, n) => (
                <p key={n}>
                  <span className={cn("font-medium", i.severity === "high" ? "text-reject" : i.severity === "medium" ? "text-caution" : "text-ink-muted")}>
                    {i.severity}:
                  </span>{" "}
                  {i.issue}
                </p>
              ))}
            </div>
          )}
          {missing && (
            <p role="status" className="border-b border-rule bg-caution-tint px-4 py-2 text-[14px]">
              <span className="font-mono text-[13px]">{missing}</span> isn't in the project: the review flagged it as
              missing or it was never written.{current ? " Showing another file instead." : ""}
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-auto bg-code-ground">
            {current ? (
              <CodeView path={current} code={content} wrap={wrap} />
            ) : (
              <p className="p-6 text-ink-muted">Nothing has been generated for this run yet.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
