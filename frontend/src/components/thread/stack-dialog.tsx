import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Stack } from "@/lib/api"

const fields = [
  ["framework", "Framework", "FastAPI, NestJS, Gin, Spring Boot…"],
  ["database", "Database", "PostgreSQL, MySQL, MongoDB…"],
  ["orm", "ORM / data layer", "SQLAlchemy, Prisma, GORM…"],
  ["auth", "Authentication", "JWT, sessions, API keys, OAuth…"],
] as const

export function StackDialog({
  open, onOpenChange, initial, notes, onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial: Stack
  notes: string
  onSubmit: (stack: Stack) => void
}) {
  const id = useId()
  const [form, setForm] = useState({
    framework: initial.framework ?? "",
    database: initial.database ?? "",
    orm: initial.orm ?? "",
    auth: initial.auth ?? "",
    docker: Boolean(initial.docker),
    extras: (initial.extras ?? []).join(", "),
  })
  const missing = !form.framework.trim()
  const extras = form.extras.split(",").map((x) => x.trim()).filter(Boolean)
  const extrasError = extras.length > 20
    ? `At most 20 extras (you have ${extras.length}).`
    : extras.some((x) => x.length > 100) ? "Each extra must be 100 characters or fewer." : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (missing || extrasError) return
            onSubmit({
              framework: form.framework.trim(),
              database: form.database.trim(),
              orm: form.orm.trim(),
              auth: form.auth.trim(),
              docker: form.docker,
              extras,
            })
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-serif text-[20px]">Change the stack</DialogTitle>
            <DialogDescription>
              Starts from the recommendation. Only the framework is required; leave anything else blank to let the
              planner decide.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {fields.map(([key, label, placeholder]) => (
              <div key={key}>
                <Label htmlFor={`${id}-${key}`} className="mb-1.5 block font-normal text-ink-muted">
                  {label}{key === "framework" && " (required)"}
                </Label>
                <Input
                  id={`${id}-${key}`}
                  value={form[key]}
                  maxLength={100}
                  placeholder={placeholder}
                  aria-invalid={key === "framework" && missing ? true : undefined}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </div>
            ))}
            <div className="sm:col-span-2">
              <Label htmlFor={`${id}-extras`} className="mb-1.5 block font-normal text-ink-muted">Extras, comma-separated</Label>
              <Input
                id={`${id}-extras`}
                value={form.extras}
                placeholder="Redis cache, Celery workers, OpenTelemetry"
                aria-invalid={extrasError ? true : undefined}
                aria-describedby={extrasError ? `${id}-extras-error` : undefined}
                onChange={(e) => setForm({ ...form, extras: e.target.value })}
              />
              {extrasError && <p id={`${id}-extras-error`} className="mt-1 text-[13px] text-reject">{extrasError}</p>}
            </div>
            <label htmlFor={`${id}-docker`} className="flex items-center gap-2 sm:col-span-2">
              <Checkbox id={`${id}-docker`} checked={form.docker} onCheckedChange={(v) => setForm({ ...form, docker: v === true })} />
              Include a Dockerfile and compose file
            </label>
          </div>

          {notes.trim() && (
            <p className="mt-4 rounded-lg bg-bubble px-3 py-2 text-[14px]">
              <span className="text-ink-muted">Your notes from the message box go along: </span>
              {notes.trim()}
            </p>
          )}

          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={missing || Boolean(extrasError)}>Build with this stack</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
