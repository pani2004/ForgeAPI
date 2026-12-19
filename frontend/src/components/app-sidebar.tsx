import { MoreHorizontal, PanelLeftClose, Pencil, Plus, Search, Settings, X } from "lucide-react"
import { forwardRef, useMemo, useState } from "react"

import { Wordmark } from "@/components/brand"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Access, Readiness } from "@/lib/api"
import { runTitle, serverText } from "@/lib/format"
import { outcomeLabel } from "@/lib/stations"
import type { RunRecord } from "@/lib/storage"
import { cn } from "@/lib/utils"

function groupOf(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "Older"
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const day = 86_400_000
  if (d >= start) return "Today"
  if (d.getTime() >= start.getTime() - day) return "Yesterday"
  if (d.getTime() >= start.getTime() - 7 * day) return "Previous 7 days"
  if (d.getTime() >= start.getTime() - 30 * day) return "Previous 30 days"
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" })
}

const outcomeClass: Record<NonNullable<RunRecord["outcome"]>, string> = {
  running: "text-temper",
  waiting: "text-temper",
  stopped: "text-reject",
  accepted: "text-accept",
  hold: "text-reject",
}

type Props = {
  runs: RunRecord[]
  selected: string | null
  readiness: Readiness | "unreachable" | null
  access: Access
  onSelect: (threadId: string) => void
  onNew: () => void
  onClose: () => void
  onRename: (threadId: string) => void
  onForget: (threadId: string) => void
  onOpenSettings: () => void
}

export const AppSidebar = forwardRef<HTMLInputElement, Props>(function AppSidebar(
  { runs, selected, readiness, access, onSelect, onNew, onClose, onRename, onForget, onOpenSettings },
  searchRef,
) {
  const [query, setQuery] = useState("")
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? runs.filter((r) => `${runTitle(r)} ${r.prompt}`.toLowerCase().includes(q)) : runs
  }, [runs, query])
  const groups = useMemo(() => {
    const map = new Map<string, RunRecord[]>()
    for (const r of filtered) {
      const g = groupOf(r.createdAt)
      map.set(g, [...(map.get(g) ?? []), r])
    }
    return [...map.entries()]
  }, [filtered])
  const status = serverText(readiness, access)

  return (
    <nav aria-label="Runs" className="flex h-full min-h-0 flex-col bg-sidebar-ground">
      <div className="flex h-14 shrink-0 items-center justify-between px-3">
        <Wordmark />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Hide sidebar">
              <PanelLeftClose aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Hide sidebar (Ctrl+B)</TooltipContent>
        </Tooltip>
      </div>

      <div className="space-y-2 px-3 pb-2">
        <Button onClick={onNew} variant={selected ? "outline" : "default"} className="w-full justify-start rounded-xl">
          <Plus aria-hidden />New run
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search runs"
            aria-label="Search runs (Ctrl+K)"
            className="h-9 w-full rounded-xl border border-transparent bg-ground/70 pr-12 pl-8 text-[14px] placeholder:text-ink-muted focus-visible:border-rule-strong focus-visible:outline-none"
          />
          <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[12px] text-ink-muted">Ctrl K</kbd>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {runs.length === 0 && (
          <p className="px-2 py-2 text-[13px] text-ink-muted">
            Runs you start in this browser appear here, grouped by day, with their review result.
          </p>
        )}
        {runs.length > 0 && filtered.length === 0 && (
          <p className="px-2 py-2 text-[13px] text-ink-muted">No run titles or requests match “{query}”.</p>
        )}
        {groups.map(([group, items]) => (
          <section key={group} className="mt-3 first:mt-1" aria-label={group}>
            <h2 className="px-2 pb-1 text-[12.5px] font-medium text-ink-muted">{group}</h2>
            <ul>
              {items.map((run) => (
                <li key={run.threadId} className="group relative">
                  <button
                    type="button"
                    onClick={() => onSelect(run.threadId)}
                    aria-current={selected === run.threadId ? "page" : undefined}
                    className={cn(
                      "block w-full rounded-lg px-2 py-1.5 pr-9 text-left hover:bg-bubble",
                      selected === run.threadId && "bg-bubble",
                    )}
                  >
                    <span className="block truncate text-[14px]">{runTitle(run)}</span>
                    {run.outcome && (
                      <span className={cn("block truncate text-[12.5px]", outcomeClass[run.outcome])}>
                        {outcomeLabel[run.outcome]}
                      </span>
                    )}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Actions for ${runTitle(run)}`}
                        className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      <DropdownMenuItem onSelect={() => onRename(run.threadId)}><Pencil aria-hidden />Rename</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onForget(run.threadId)}><X aria-hidden />Remove from list</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="shrink-0 border-t border-rule px-3 py-2.5">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-bubble"
        >
          <Settings className="size-4 shrink-0 text-ink-muted" aria-hidden />
          <span className="min-w-0">
            <span className="block text-[14px]">Settings</span>
            <span className={cn("block truncate text-[12.5px]", status.bad ? "text-reject" : "text-ink-muted")} role="status">
              {status.text}
            </span>
          </span>
        </button>
      </div>
    </nav>
  )
})
