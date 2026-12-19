import { useCallback, useEffect, useId, useRef, useState } from "react"
import { toast, Toaster } from "sonner"

import { AppSidebar } from "@/components/app-sidebar"
import { SettingsDialog } from "@/components/settings-dialog"
import { RunThread } from "@/components/thread/run-thread"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Welcome } from "@/components/welcome"
import { api, type Access, type Readiness } from "@/lib/api"
import { runTitle } from "@/lib/format"
import { forgetRun, runAction, useRunner } from "@/lib/runner"
import { loadRuns, readItem, saveRuns, writeItem, type RunRecord } from "@/lib/storage"
import { useTheme } from "@/lib/theme"

const SIDEBAR_KEY = "forgeapi.sidebar"

function threadFromHash(): string | null {
  const m = /^#\/runs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(window.location.hash)
  return m ? m[1].toLowerCase() : null
}

// crypto.randomUUID only exists in secure contexts (https or localhost); opening the dev server
// over a LAN address is plain http, so fall back to getRandomValues, which works everywhere.
function newThreadId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// A run opened by link from another browser isn't in the local list yet.
function withLinkedRun(runs: RunRecord[], threadId: string | null): RunRecord[] {
  if (!threadId || runs.some((r) => r.threadId === threadId)) return runs
  return [{ threadId, prompt: "Opened from a link", createdAt: new Date().toISOString() }, ...runs]
}

function useReadiness() {
  const [state, setState] = useState<Readiness | "unreachable" | null>(null)
  const [access, setAccess] = useState<Access>("unknown")
  useEffect(() => {
    let cancelled = false
    const check = () => {
      api.ready().then(
        (r) => !cancelled && setState(r),
        () => !cancelled && setState("unreachable"),
      )
      api.access().then((a) => !cancelled && setAccess(a))
    }
    void check()
    const id = window.setInterval(check, 30_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])
  return { readiness: state, access }
}

function useIsDesktop() {
  const query = "(min-width: 1024px)"
  const [desktop, setDesktop] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setDesktop(m.matches)
    m.addEventListener("change", on)
    return () => m.removeEventListener("change", on)
  }, [])
  return desktop
}

export default function App() {
  const [runs, setRuns] = useState<RunRecord[]>(() => withLinkedRun(loadRuns(), threadFromHash()))
  const [selected, setSelected] = useState<string | null>(threadFromHash)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [sidebarPref, setSidebarPref] = useState(() => readItem(SIDEBAR_KEY) !== "closed")
  const [mobileNav, setMobileNav] = useState(false)
  const [theme, setTheme, isDark] = useTheme()
  const desktop = useIsDesktop()
  const { readiness, access } = useReadiness()
  const searchRef = useRef<HTMLInputElement>(null)
  useRunner(null) // re-render when any run's request state changes

  const sidebarOpen = desktop ? sidebarPref : mobileNav

  const warnedStorage = useRef(false)
  useEffect(() => {
    if (!saveRuns(runs) && !warnedStorage.current) {
      warnedStorage.current = true
      toast.error("This browser isn't saving the run list (storage is full or disabled). Runs still work on the server.")
    }
  }, [runs])

  useEffect(() => {
    const onHash = () => {
      const id = threadFromHash()
      setRuns((prev) => withLinkedRun(prev, id))
      setSelected(id)
    }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])

  const select = useCallback((threadId: string | null) => {
    window.location.hash = threadId ? `/runs/${threadId}` : ""
    setSelected(threadId)
    setMobileNav(false)
  }, [])

  const toggleSidebar = useCallback(() => {
    if (desktop) {
      setSidebarPref((open) => {
        writeItem(SIDEBAR_KEY, open ? "closed" : "open")
        return !open
      })
    } else {
      setMobileNav((o) => !o)
    }
  }, [desktop])

  const updateRecord = useCallback((threadId: string, patch: Partial<RunRecord>) => {
    setRuns((prev) => {
      const i = prev.findIndex((r) => r.threadId === threadId)
      if (i === -1) return prev
      const merged = { ...prev[i], ...patch }
      if ((Object.keys(patch) as (keyof RunRecord)[]).every((k) => prev[i][k] === merged[k])) return prev
      const next = [...prev]
      next[i] = merged
      return next
    })
  }, [])

  const forget = useCallback((threadId: string) => {
    setRuns((prev) => prev.filter((r) => r.threadId !== threadId))
    forgetRun(threadId)
    if (threadId === selected) select(null)
  }, [select, selected])

  const start = useCallback((prompt: string) => {
    const threadId = newThreadId()
    setRuns((prev) => [{ threadId, prompt, createdAt: new Date().toISOString(), outcome: "running" }, ...prev])
    select(threadId)
    void runAction(threadId, () => api.start(prompt, threadId))
  }, [select])

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k === "k") {
        e.preventDefault()
        if (!sidebarOpen) toggleSidebar()
        window.setTimeout(() => searchRef.current?.focus(), 50)
      } else if (k === "b") {
        e.preventDefault()
        toggleSidebar()
      } else if (k === "o" && e.shiftKey) {
        e.preventDefault()
        select(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [sidebarOpen, toggleSidebar, select])

  const record = selected ? runs.find((r) => r.threadId === selected) : undefined

  const sidebar = (
    <AppSidebar
      ref={searchRef}
      runs={runs}
      selected={selected}
      readiness={readiness}
      access={access}
      onSelect={select}
      onNew={() => select(null)}
      onClose={toggleSidebar}
      onRename={setRenaming}
      onForget={forget}
      onOpenSettings={() => setSettingsOpen(true)}
    />
  )

  return (
    <div className="flex h-full">
      <button
        type="button"
        onClick={() => document.getElementById("main")?.focus()}
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to the conversation
      </button>

      {desktop ? (
        sidebarPref && <aside className="w-[272px] shrink-0 border-r border-rule">{sidebar}</aside>
      ) : (
        <Sheet open={mobileNav} onOpenChange={setMobileNav}>
          <SheetContent side="left" className="w-[290px] p-0" showCloseButton={false}>
            <SheetTitle className="sr-only">Runs</SheetTitle>
            {sidebar}
          </SheetContent>
        </Sheet>
      )}

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
        {record ? (
          <RunThread
            key={record.threadId}
            record={record}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            onRecord={updateRecord}
            onForget={forget}
            onRename={setRenaming}
            onStartNew={start}
          />
        ) : (
          <Welcome
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            onStart={start}
          />
        )}
      </main>

      <SettingsDialog
        key={String(settingsOpen)}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        theme={theme}
        onTheme={setTheme}
        readiness={readiness}
        access={access}
      />

      <RenameDialog
        key={renaming ?? "closed"}
        run={renaming ? runs.find((r) => r.threadId === renaming) : undefined}
        onClose={() => setRenaming(null)}
        onSave={(title) => {
          if (renaming) updateRecord(renaming, { title: title || undefined })
          setRenaming(null)
        }}
      />

      <Toaster theme={isDark ? "dark" : "light"} position="bottom-right" toastOptions={{ className: "font-sans" }} />
    </div>
  )
}

function RenameDialog({ run, onClose, onSave }: { run?: RunRecord; onClose: () => void; onSave: (title: string) => void }) {
  const id = useId()
  const [value, setValue] = useState(run ? runTitle(run) : "")
  return (
    <Dialog open={Boolean(run)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSave(value.trim().slice(0, 120))
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-serif text-[20px]">Rename run</DialogTitle>
          </DialogHeader>
          <Label htmlFor={`${id}-title`} className="mt-4 mb-1.5 block font-normal text-ink-muted">Name</Label>
          <Input id={`${id}-title`} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} autoFocus />
          <p className="mt-1.5 text-[13px] text-ink-muted">Leave empty to use the project name. Names are stored in this browser.</p>
          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">Save name</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
