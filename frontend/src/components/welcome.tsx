import { PanelLeft } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Composer, type ComposerHandle } from "@/components/composer"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const MAX_PROMPT = 20_000

const examples = [
  {
    label: "Clinic appointments",
    prompt:
      "Appointment booking API for a physiotherapy clinic. Patients, therapists, rooms and 30-minute slots; patients book and cancel, therapists set weekly availability, no double-booking of a therapist or room. JWT auth with patient and staff roles. FastAPI, PostgreSQL, SQLAlchemy, Docker.",
  },
  {
    label: "Warehouse stock",
    prompt:
      "Inventory API for a small warehouse: SKUs, bin locations, stock movements (receive, pick, transfer, adjust) with an audit trail, and a low-stock report per SKU. API-key auth for handheld scanners. NestJS and PostgreSQL.",
  },
  {
    label: "Football league",
    prompt:
      "REST API for an amateur football league: teams, players, fixtures, results and a computed league table (3 points a win, goal difference as tiebreak). Public read endpoints, admin-only writes.",
  },
  {
    label: "Recipe sharing",
    prompt:
      "Recipe sharing API: users, recipes with ingredients and steps, tags, ratings (one per user per recipe), and full-text search over titles and ingredients.",
  },
]

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
}

export function Welcome({
  sidebarOpen, onToggleSidebar, onStart,
}: {
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onStart: (prompt: string) => void
}) {
  const [prompt, setPrompt] = useState("")
  const composer = useRef<ComposerHandle>(null)
  useEffect(() => composer.current?.focus(), [])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center px-3">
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
      </header>

      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pt-[12vh] pb-10">
        <div className="w-full max-w-[44rem]">
          <h1 className="text-center font-serif text-[34px] leading-tight font-medium tracking-[-0.015em] text-ink">
            {greeting()}. What are we building?
          </h1>
          <p className="mx-auto mt-2 max-w-[34rem] text-center text-ink-muted">
            Describe the API: its resources, the rules between them, and who may do what. Anything you leave open gets
            proposed for your approval before planning.
          </p>

          <div className="mt-6">
            <Composer
              ref={composer}
              size="large"
              value={prompt}
              onChange={setPrompt}
              onSubmit={() => onStart(prompt.trim())}
              placeholder="An API for…"
              submitLabel="Generate the backend"
              maxLength={MAX_PROMPT}
              hint="Enter to generate, Shift+Enter for a new line"
            />
          </div>

          <div className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Example requests">
            {examples.map((ex) => (
              <button
                key={ex.label}
                type="button"
                title={ex.prompt}
                onClick={() => {
                  setPrompt(ex.prompt)
                  composer.current?.focus()
                }}
                className="rounded-full border border-rule-strong/80 bg-surface px-3.5 py-1.5 text-[14px] text-ink hover:border-rule-strong hover:bg-bubble"
              >
                {ex.label}
              </button>
            ))}
          </div>
          <p className="mt-3 text-center text-[13px] text-ink-muted">
            Examples fill the box so you can edit them before generating.
          </p>
        </div>
      </div>
    </div>
  )
}
