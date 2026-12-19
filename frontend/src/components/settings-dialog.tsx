import { useId } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import type { Access, Readiness } from "@/lib/api"
import { serverText } from "@/lib/format"
import type { ThemePref } from "@/lib/theme"
import { cn } from "@/lib/utils"

const shortcuts: [string, string][] = [
  ["Ctrl K", "Search runs"],
  ["Ctrl Shift O", "New run"],
  ["Ctrl B", "Show or hide the sidebar"],
  ["Enter", "Send the message"],
  ["Shift Enter", "New line in the message"],
  ["Esc", "Close the files panel"],
]

export function SettingsDialog({
  open, onOpenChange, theme, onTheme, readiness, access,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  theme: ThemePref
  onTheme: (t: ThemePref) => void
  readiness: Readiness | "unreachable" | null
  access: Access
}) {
  const id = useId()
  const status = serverText(readiness, access)
  const checks = readiness && readiness !== "unreachable"
    ? [["Database", readiness.database], ["Language model key", readiness.llm_configured], ["Workflow", readiness.workflow]] as const
    : []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-serif text-[22px]">Settings</DialogTitle>
          <DialogDescription>Appearance is saved in this browser.</DialogDescription>
        </DialogHeader>

        <section className="mt-2 space-y-2" aria-labelledby={`${id}-server-h`}>
          <h3 id={`${id}-server-h`} className="font-medium">Connection</h3>
          <p className={cn("text-[14px]", status.bad ? "text-reject" : "text-ink")}>{status.text}</p>
          {checks.length > 0 && (
            <dl className="divide-y divide-rule rounded-xl border border-rule text-[14px]">
              {checks.map(([label, ok]) => (
                <div key={label} className="flex justify-between px-3 py-2">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className={ok ? "text-accept" : "text-reject"}>{ok ? "OK" : "Not ready"}</dd>
                </div>
              ))}
            </dl>
          )}
          {access === "key-needed" && (
            <p className="text-[14px] text-ink-muted">
              The backend wants an access key that the frontend server didn't send. Set{" "}
              <span className="font-mono text-[13px]">API_KEYS</span> in the project's{" "}
              <span className="font-mono text-[13px]">.env</span> and restart the frontend server.
            </p>
          )}
        </section>

        <section className="mt-5 space-y-2" aria-labelledby={`${id}-theme-h`}>
          <h3 id={`${id}-theme-h`} className="font-medium">Appearance</h3>
          <div role="radiogroup" aria-labelledby={`${id}-theme-h`} className="inline-flex rounded-xl bg-bubble p-1">
            {(["light", "dark", "system"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={theme === t}
                onClick={() => onTheme(t)}
                className={cn("rounded-lg px-3.5 py-1.5 text-[14px]", theme === t ? "bg-surface text-ink shadow-composer" : "text-ink-muted hover:text-ink")}
              >
                {{ light: "Light", dark: "Dark", system: "Match system" }[t]}
              </button>
            ))}
          </div>
        </section>


        <section className="mt-5 space-y-2" aria-labelledby={`${id}-keys-h`}>
          <h3 id={`${id}-keys-h`} className="font-medium">Keyboard shortcuts</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[14px]">
            {shortcuts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt><kbd className="rounded-md border border-rule-strong bg-ground px-1.5 py-0.5 font-mono text-[12.5px]">{k}</kbd></dt>
                <dd className="text-ink-muted">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
