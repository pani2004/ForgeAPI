import { Download, FileCode2, Link2, MoreHorizontal, PanelLeft, Pencil, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { Composer } from "@/components/composer"
import { FilesPanel } from "@/components/files-panel"
import { StackDialog } from "@/components/thread/stack-dialog"
import { StoppedRow, TurnView, WorkingRow } from "@/components/thread/turns"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type Stack } from "@/lib/api"
import { clearError, errorFor, runAction, stopWatching, useRunner } from "@/lib/runner"
import { outcomeLabel, outcomeOf, type Snapshot } from "@/lib/stations"
import { readItem, writeItem, type RunRecord } from "@/lib/storage"
import { buildThread } from "@/lib/thread"
import { cn } from "@/lib/utils"

const PANEL_KEY = "forgeapi.panelWidth"
const MAX_PROMPT = 20_000

export function RunThread({
  record, sidebarOpen, onToggleSidebar, onRecord, onForget, onRename, onStartNew,
}: {
  record: RunRecord
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onRecord: (threadId: string, patch: Partial<RunRecord>) => void
  onForget: (threadId: string) => void
  onRename: (threadId: string) => void
  onStartNew: (prompt: string) => void
}) {
  const threadId = record.threadId
  const runner = useRunner(threadId)
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [loadError, setLoadError] = useState<ApiError | null>(null)
  const [draft, setDraft] = useState("")
  const [panelOpen, setPanelOpen] = useState(false)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [stackDialog, setStackDialog] = useState(false)
  // A custom stack whose submission failed, so reopening the dialog doesn't lose the edits.
  const [stackDraft, setStackDraft] = useState<Stack | null>(null)
  const [files, setFiles] = useState<Record<string, string>>({})
  const filesRevision = useRef<string | null>(null)
  const requestSeq = useRef(0)
  const stopResize = useRef<(() => void) | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [panelWidth, setPanelWidth] = useState(() => Number(readItem(PANEL_KEY)) || 560)
  const scroller = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)
  const autoOpened = useRef(false)

  // Polls send no file contents; the files are refetched only when their revision changes.
  // Each refresh takes a sequence number and only the newest one may write state, so a slow
  // response can never overwrite a newer one.
  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current
    try {
      let s = await api.state(threadId, false)
      let nextFiles: Record<string, string> | null = null
      if ((s.files_revision ?? "") !== filesRevision.current) {
        s = await api.state(threadId, true)
        nextFiles = s.values.generated_files ?? {}
      }
      if (seq !== requestSeq.current) return
      if (nextFiles) {
        filesRevision.current = s.files_revision ?? ""
        setFiles(nextFiles)
      }
      setSnap((prev) => ({
        values: { ...s.values, generated_files: nextFiles ?? prev?.values.generated_files ?? {} },
        next: s.next,
        interrupt: s.interrupt,
      }))
      setLoadError(null)
      if (s.interrupt || s.next.length === 0) stopWatching(threadId)
    } catch (err) {
      if (seq !== requestSeq.current) return
      const e = err instanceof ApiError ? err : new ApiError(String(err), 0)
      if (e.status === 404 && runner.busy) return // first checkpoint not written yet
      // Gone or not ours: following it can never succeed, so stop polling.
      if (e.status === 404 || e.status === 401) stopWatching(threadId)
      setLoadError(e)
    }
  }, [threadId, runner.busy])

  useEffect(() => {
    void refresh()
  }, [refresh, runner.version])

  // One request at a time: the next poll is scheduled only after the previous one answered.
  useEffect(() => {
    if (!runner.busy && !runner.watching) return
    const every = runner.busy ? 1500 : 3000
    let stopped = false
    let timer = 0
    const tick = async () => {
      await refresh()
      if (!stopped) timer = window.setTimeout(tick, every)
    }
    timer = window.setTimeout(tick, every)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [runner.busy, runner.watching, refresh])

  useEffect(() => () => stopResize.current?.(), [])

  const busy = runner.busy || runner.watching
  const thread = useMemo(() => (snap ? buildThread(snap, busy) : null), [snap, busy])
  const fileCount = Object.keys(files).length
  const issues = useMemo(() => snap?.values.review_feedback ?? [], [snap])

  useEffect(() => {
    if (snap) onRecord(threadId, { outcome: outcomeOf(snap, busy), projectName: snap.values.project_name })
    else if (loadError && !busy) onRecord(threadId, { outcome: undefined })
  }, [snap, busy, loadError, threadId, onRecord])

  // Keep the newest turn in view, unless the reader has scrolled up to look at something.
  const turnCount = thread?.turns.length ?? 0
  useEffect(() => {
    const el = scroller.current
    if (el && pinnedToBottom.current) el.scrollTo({ top: el.scrollHeight })
  }, [turnCount, thread?.activity.state, snap?.values.current_step_index])

  const openFile = useCallback((path: string) => {
    setSelectedFile(path)
    setPanelOpen(true)
  }, [])

  // Open the files panel once, the first time files appear while you're watching (wide screens only).
  const shouldAutoOpen = busy && fileCount > 0
  useEffect(() => {
    if (!shouldAutoOpen || autoOpened.current || window.innerWidth < 1280) return
    autoOpened.current = true
    setPanelOpen(true)
  }, [shouldAutoOpen])

  // Esc closes the files panel.
  useEffect(() => {
    if (!panelOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog]")) setPanelOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [panelOpen])

  const resume = () => runAction(threadId, () => api.resume(threadId))

  function decide(decision: { use_recommended: true } | { custom_stack: Stack }) {
    const notes = draft.trim() || undefined
    const custom = "custom_stack" in decision ? decision.custom_stack : null
    setDraft("")
    setStackDialog(false)
    void runAction(threadId, () => api.clarify({ thread_id: threadId, ...decision, notes })).then((ok) => {
      if (ok) {
        setStackDraft(null)
        return
      }
      // Rejected before the run continued (validation, rate limit, network): give the input back.
      // A 500/502 means the run went on and failed later, so the old answer no longer applies.
      const status = errorFor(threadId)?.status
      if (status === 500 || status === 502) return
      setDraft((d) => d || notes || "")
      if (custom) setStackDraft(custom)
    })
  }

  async function download() {
    try {
      const { blob, filename, review } = await api.download(threadId)
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = filename
      a.click()
      // Revoking right away can cancel the download in some browsers before the blob is read.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      if (review === "passed") toast.success(`Downloaded ${filename}`)
      else if (review === "exhausted") toast.warning(`Downloaded ${filename}. Review didn't pass: read the findings before running it.`)
      else toast.warning(`Downloaded ${filename}. The run hasn't finished review, so the code may be incomplete.`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function remove() {
    try {
      await api.remove(threadId)
      setConfirmDelete(false)
      toast.success("Run deleted from the server")
      onForget(threadId)
    } catch (err) {
      setConfirmDelete(false)
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#/runs/${threadId}`)
      toast.success("Link copied. It opens for anyone using the same API key.")
    } catch {
      toast.error("The browser blocked clipboard access.")
    }
  }

  function startResize(e: React.PointerEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = panelWidth
    const move = (ev: PointerEvent) => {
      const w = Math.min(Math.max(startW + (startX - ev.clientX), 380), window.innerWidth * 0.7)
      setPanelWidth(w)
    }
    const detach = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      stopResize.current = null
    }
    const up = () => {
      detach()
      setPanelWidth((w) => {
        writeItem(PANEL_KEY, String(Math.round(w)))
        return w
      })
    }
    stopResize.current?.()
    stopResize.current = detach
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const title = record.title ?? snap?.values.project_name ?? record.prompt.split("\n")[0]
  const status = snap ? outcomeOf(snap, busy) : undefined
  const waiting = Boolean(snap?.interrupt)
  const activity = thread?.activity

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="flex h-14 shrink-0 items-center gap-2 px-3">
          {!sidebarOpen && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" onClick={onToggleSidebar} aria-label="Show sidebar">
                  <PanelLeft aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Show sidebar (Ctrl+B)</TooltipContent>
            </Tooltip>
          )}
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <h1 className="truncate font-medium">{title}</h1>
            {status && (
              <span className={cn("shrink-0 text-[13px]",
                status === "accepted" ? "text-accept" : status === "hold" || status === "stopped" ? "text-reject" : "text-temper")}>
                {outcomeLabel[status]}
              </span>
            )}
          </div>
          <Button variant={panelOpen ? "secondary" : "ghost"} size="sm" onClick={() => setPanelOpen((o) => !o)} disabled={!snap}
            aria-pressed={panelOpen}>
            <FileCode2 aria-hidden />
            Files{fileCount ? ` (${fileCount})` : ""}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Run actions"><MoreHorizontal aria-hidden /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => onRename(threadId)}><Pencil aria-hidden />Rename</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyLink()}><Link2 aria-hidden />Copy link</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void download()} disabled={!fileCount}><Download aria-hidden />Download .zip</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onForget(threadId)}><X aria-hidden />Remove from this list</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)} disabled={!snap}>
                <Trash2 aria-hidden />Delete run…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        {/* Thread */}
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
          }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto w-full max-w-[46rem] space-y-7 px-4 pt-4 pb-10">
            {!snap && loadError && !runner.error && (
              <div className="rounded-xl border border-rule bg-surface p-5">
                <h2 className="font-serif text-[20px] font-semibold">This run couldn't be opened</h2>
                <p className="mt-1 text-ink-muted">{loadError.message}</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="outline" onClick={() => void refresh()}>Try again</Button>
                  <Button variant="outline" onClick={() => onForget(threadId)}>Remove it from this list</Button>
                </div>
              </div>
            )}
            {!snap && !loadError && (
              <>
                <TurnView turn={{ kind: "user", text: record.prompt }} busy files={{}} onApprove={noop} onCustomize={noop}
                  onOpenFile={noop} onShowFiles={noop} onDownload={noop} />
                <WorkingRow label={runner.busy ? "Reading your request" : "Loading the run"} since={runner.since} following={false} />
              </>
            )}
            {thread?.turns.map((turn, i) => (
              <TurnView
                key={`${turn.kind}-${i}`}
                turn={turn}
                busy={runner.busy}
                files={files}
                onApprove={() => decide({ use_recommended: true })}
                onCustomize={() => setStackDialog(true)}
                onOpenFile={openFile}
                onShowFiles={() => setPanelOpen(true)}
                onDownload={() => void download()}
              />
            ))}
            {activity?.state === "working" && (
              <WorkingRow label={activity.label} since={runner.since} following={runner.watching && !runner.busy} />
            )}
            {activity?.state === "stopped" && !runner.error && (
              <StoppedRow at={activity.at} onResume={() => void resume()} busy={busy} />
            )}
            {runner.error && (
              <div role="alert">
                {activity?.state === "stopped" && runner.error.retryable ? (
                  <StoppedRow at={activity.at} message={runner.error.message} onResume={() => {
                    clearError(threadId)
                    void resume()
                  }} busy={busy} />
                ) : (
                  <div className="rounded-xl border border-reject/40 bg-reject-tint px-4 py-3">
                    <p>{runner.error.message}</p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => clearError(threadId)}>Dismiss</Button>
                      {!snap && (
                        <Button size="sm" variant="outline" onClick={() => onForget(threadId)}>Remove it from this list</Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Dock */}
        <div className="shrink-0 px-4 pb-4">
          <div className="mx-auto w-full max-w-[46rem]">
            {waiting ? (
              <Composer
                value={draft}
                onChange={setDraft}
                onSubmit={() => decide({ use_recommended: true })}
                allowEmpty
                placeholder="Answer the questions or add constraints, then press Enter to approve the stack"
                submitLabel="Approve the stack with this reply"
                disabled={runner.busy}
                maxLength={2000}
                hint="Enter approves the recommended stack, with your reply if you wrote one. Use “Change the stack…” above to edit it."
              />
            ) : (
              <Composer
                value={draft}
                onChange={setDraft}
                onSubmit={() => {
                  onStartNew(draft.trim())
                  setDraft("")
                }}
                placeholder="Describe another backend to start a new run"
                submitLabel="Start a new run"
                maxLength={MAX_PROMPT}
                hint="This run's code stays here; a new run opens alongside it."
              />
            )}
          </div>
        </div>
      </div>

      {/* Files panel: side by side on wide screens, full-screen sheet on small ones */}
      {panelOpen && snap && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize files panel"
            onPointerDown={startResize}
            className="hidden w-1.5 shrink-0 cursor-col-resize border-l border-rule bg-transparent hover:bg-temper-tint lg:block"
          />
          <div
            style={{ "--panel-w": `${panelWidth}px` } as React.CSSProperties}
            className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[var(--panel-w)] lg:shrink-0"
          >
            <FilesPanel
              files={files}
              issues={issues}
              selected={selectedFile}
              onSelect={setSelectedFile}
              onClose={() => setPanelOpen(false)}
              onDownload={() => void download()}
            />
          </div>
        </>
      )}

      {snap?.interrupt && (
        <StackDialog
          key={String(stackDialog)}
          open={stackDialog}
          onOpenChange={setStackDialog}
          initial={stackDraft ?? snap.interrupt.recommended_stack}
          notes={draft}
          onSubmit={(stack) => decide({ custom_stack: stack })}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="rounded-2xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-serif text-[20px]">Delete this run?</DialogTitle>
            <DialogDescription>
              Removes its saved progress and generated files from the server. Download the .zip first if you want to
              keep the code. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>Keep the run</Button>
            <Button variant="destructive" onClick={() => void remove()}>Delete run</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function noop() {}
