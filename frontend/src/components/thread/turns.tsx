import { Download, FileCode2, RotateCw } from "lucide-react"
import { useEffect, useState } from "react"

import { BrandMark } from "@/components/brand"
import { Button } from "@/components/ui/button"
import type { Issue, Requirements, Stack, StackInterrupt } from "@/lib/api"
import type { Turn } from "@/lib/thread"
import { cn } from "@/lib/utils"

/* ── Frames ─────────────────────────────────────────────────────────────────── */

export function UserTurn({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const long = text.length > 600
  return (
    <div className="turn-in flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-bubble px-4 py-3">
        <p className={cn("whitespace-pre-wrap", long && !expanded && "line-clamp-6")}>{text}</p>
        {long && (
          <button type="button" onClick={() => setExpanded((e) => !e)} className="mt-1 rounded text-[13px] text-temper hover:underline">
            {expanded ? "Show less" : "Show the full request"}
          </button>
        )}
      </div>
    </div>
  )
}

export function AgentTurn({ station, children }: { station: string; children: React.ReactNode }) {
  return (
    <div className="turn-in grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
      <BrandMark className="mt-0.5 size-7" />
      <div className="min-w-0">
        <div className="mb-1 text-[13px] text-ink-muted">{station}</div>
        {children}
      </div>
    </div>
  )
}

function Prose({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("font-serif text-[16.5px] leading-[1.65] text-ink", className)}>{children}</div>
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("mt-3 rounded-xl border border-rule bg-surface", className)}>{children}</div>
}

/* ── Station turns ──────────────────────────────────────────────────────────── */

function AnalysisTurn({ requirements: r }: { requirements: Requirements }) {
  const needs = [r.needs_crud && "CRUD endpoints", r.needs_auth && "authentication", r.needs_payment && "payments"].filter(Boolean)
  return (
    <AgentTurn station="Analysis">
      <Prose>
        <p>{r.summary ?? "I've read the request."}</p>
        {needs.length > 0 && (
          <p className="mt-2">
            This is {article(r.project_type)} <strong className="font-semibold">{r.project_type ?? "backend"}</strong> API that needs {joinWords(needs as string[])}.
          </p>
        )}
        {r.missing_info && r.missing_info.length > 0 && (
          <p className="mt-2 text-ink-muted">Not specified: {joinWords(r.missing_info)}.</p>
        )}
      </Prose>
    </AgentTurn>
  )
}

export function StackSpec({ stack }: { stack: Stack }) {
  const rows: [string, React.ReactNode][] = [
    ["Framework", stack.framework],
    ["Database", stack.database],
    ["ORM", stack.orm],
    ["Auth", stack.auth],
    ["Docker", stack.docker ? "Included" : "Not included"],
    ["Extras", stack.extras?.length ? stack.extras.join(", ") : ""],
  ]
  return (
    <dl className="divide-y divide-rule">
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-3 px-4 py-2">
          <dt className="text-ink-muted">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function ApprovalTurn({
  interrupt, busy, onApprove, onCustomize,
}: { interrupt: StackInterrupt; busy: boolean; onApprove: () => void; onCustomize: () => void }) {
  const questions = interrupt.clarification_questions ?? []
  const retryNote = interrupt.message && !interrupt.message.startsWith("Approve or customize") ? interrupt.message : null
  return (
    <AgentTurn station="Stack">
      <Prose>
        <p>Before I plan anything, here's the stack I'd use. Approve it, or change any part of it.</p>
      </Prose>
      {retryNote && <p role="alert" className="mt-2 text-reject">{retryNote}</p>}
      <Card>
        <StackSpec stack={interrupt.recommended_stack} />
        <div className="flex flex-wrap gap-2 border-t border-rule px-4 py-3">
          <Button onClick={onApprove} disabled={busy}>Use this stack</Button>
          <Button variant="outline" onClick={onCustomize} disabled={busy}>Change the stack…</Button>
        </div>
      </Card>
      {questions.length > 0 && (
        <Prose className="mt-4">
          <p>A few things that would shape the plan:</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-6">
            {questions.map((q, i) => <li key={i}>{q}</li>)}
          </ol>
          <p className="mt-2 text-[15px] text-ink-muted">
            Answer in the message box below; your reply goes to the planner along with the stack.
          </p>
        </Prose>
      )}
    </AgentTurn>
  )
}

function StackTurn({ stack, source, notes }: { stack: Stack; source: string; notes?: string }) {
  const lead =
    source === "custom" ? "Building on the stack you specified."
      : source === "recommended" ? "Building on the stack you approved."
        : "Your request named the stack, so I'm building on it directly."
  return (
    <AgentTurn station="Stack">
      <Prose><p>{lead}</p></Prose>
      <Card><StackSpec stack={stack} /></Card>
      {notes && (
        <p className="mt-2 text-[14px] text-ink-muted">
          Your notes for the planner: <span className="text-ink">{notes}</span>
        </p>
      )}
    </AgentTurn>
  )
}

function PlanTurn({
  turn, onOpenFile, files,
}: { turn: Extract<Turn, { kind: "plan" }>; onOpenFile: (p: string) => void; files: Record<string, string> }) {
  const total = turn.steps.length
  return (
    <AgentTurn station="Plan">
      <Prose>
        <p>
          {turn.done >= total
            ? `All ${total} steps are written.`
            : `I'll build this in ${total} steps. ${turn.done ? `${turn.done} written so far.` : ""}`}
        </p>
      </Prose>
      <Card>
        <ol>
          {turn.steps.map((s, i) => (
            <li key={s.step_number} className={cn("grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-x-2 px-4 py-2.5", i > 0 && "border-t border-rule")}>
              <span className={cn("tabular-nums", s.state === "pending" ? "text-ink-muted" : "text-ink")}>{s.step_number}</span>
              <div className="min-w-0">
                <div className={cn(s.state === "pending" && "text-ink-muted", s.state === "active" && "font-medium")}>{s.title}</div>
                {s.files.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {s.files.map((f) =>
                      files[f] !== undefined ? (
                        <button key={f} type="button" onClick={() => onOpenFile(f)}
                          className="rounded-md bg-bubble px-1.5 py-0.5 font-mono text-[12.5px] text-ink hover:bg-temper-tint">
                          {f}
                        </button>
                      ) : (
                        <span key={f} className="rounded-md border border-dashed border-rule-strong px-1.5 py-0.5 font-mono text-[12.5px] text-ink-muted">
                          {f}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
              <span className={cn("text-[13px] whitespace-nowrap",
                s.state === "done" ? "text-accept" : s.state === "active" ? "font-medium text-temper" : "text-ink-muted")}>
                {s.state === "done" ? "written" : s.state === "active" ? "writing" : "queued"}
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </AgentTurn>
  )
}

function ReviewTurn({ turn }: { turn: Extract<Turn, { kind: "review" }> }) {
  return (
    <AgentTurn station={`Review, round ${turn.iteration}`}>
      <Prose>
        <p>
          <span className={cn("font-semibold", turn.passed ? "text-accept" : "text-reject")}>
            {turn.passed ? "Passed." : turn.final ? "Still failing." : "Found problems."}
          </span>{" "}
          {turn.summary}
          {!turn.passed && !turn.final && " Sending them back for fixes."}
        </p>
      </Prose>
    </AgentTurn>
  )
}

function FixTurn({ files }: { files: number }) {
  return (
    <AgentTurn station="Fixes">
      <Prose><p>Rewrote {files} {files === 1 ? "file" : "files"} to address the review.</p></Prose>
    </AgentTurn>
  )
}

const severityClass: Record<Issue["severity"], string> = {
  high: "bg-reject-tint text-reject",
  medium: "bg-caution-tint text-caution",
  low: "bg-bubble text-ink-muted",
}

function VerdictTurn({
  turn, onOpenFile, onShowFiles, onDownload,
}: {
  turn: Extract<Turn, { kind: "verdict" }>
  onOpenFile: (p: string) => void
  onShowFiles: () => void
  onDownload: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const order = { high: 0, medium: 1, low: 2 }
  const issues = [...turn.issues].sort((a, b) => order[a.severity] - order[b.severity])
  const shown = showAll ? issues : issues.slice(0, 4)
  return (
    <AgentTurn station="Result">
      <Card className={cn("overflow-hidden", turn.passed ? "border-accept/40" : "border-reject/40")}>
        <div className={cn("px-5 py-4", turn.passed ? "bg-accept-tint" : "bg-reject-tint")}>
          <div className={cn("font-serif text-[22px] font-semibold", turn.passed ? "text-accept" : "text-reject")}>
            {turn.passed ? "Ready to use" : "Needs your attention"}
          </div>
          <p className="mt-1 text-ink">
            {turn.passed
              ? `${turn.files} files passed review in ${turn.iterations} ${turn.iterations === 1 ? "round" : "rounds"}.`
              : `${turn.files} files written, but high-severity findings remain after ${turn.iterations} review rounds. Read them before running the code.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={onDownload}><Download aria-hidden />Download .zip</Button>
            <Button variant="outline" onClick={onShowFiles}><FileCode2 aria-hidden />Browse the files</Button>
          </div>
        </div>
        {issues.length > 0 && (
          <div className="px-5 py-3">
            <div className="mb-1 text-[13px] text-ink-muted">Findings from the last review</div>
            <ul className="divide-y divide-rule">
              {shown.map((i, n) => (
                <li key={n} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 py-2.5">
                  <span><span className={cn("rounded-md px-1.5 py-0.5 text-[12.5px] font-medium", severityClass[i.severity])}>{i.severity}</span></span>
                  <div className="min-w-0">
                    {i.file && (
                      <button type="button" onClick={() => onOpenFile(i.file)} className="rounded font-mono text-[13px] text-temper hover:underline">
                        {i.file}
                      </button>
                    )}
                    <p>{i.issue}</p>
                    {i.suggestion && <p className="text-[14px] text-ink-muted">Suggested fix: {i.suggestion}</p>}
                  </div>
                </li>
              ))}
            </ul>
            {issues.length > 4 && (
              <button type="button" onClick={() => setShowAll((s) => !s)} className="mt-1 rounded text-[14px] text-temper hover:underline">
                {showAll ? "Show fewer" : `Show all ${issues.length} findings`}
              </button>
            )}
          </div>
        )}
      </Card>
    </AgentTurn>
  )
}

/* ── Status rows ────────────────────────────────────────────────────────────── */

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <span className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>
}

export function WorkingRow({ label, since, following }: { label: string; since: number | null; following: boolean }) {
  return (
    <div className="turn-in grid grid-cols-[28px_minmax(0,1fr)] gap-x-3" role="status" aria-live="polite">
      <BrandMark className="size-7" working />
      <p className="self-center text-ink-muted">
        <span className="text-ink">{label}</span>
        {since !== null && <> — <Elapsed since={since} /></>}
        {following && " (another tab or request is running this; following along)"}
      </p>
    </div>
  )
}

export function StoppedRow({ at, message, onResume, busy }: { at: string; message?: string; onResume: () => void; busy: boolean }) {
  return (
    <div className="turn-in grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
      <BrandMark className="size-7" />
      <div className="rounded-xl border border-reject/40 bg-reject-tint px-4 py-3">
        <p className="text-ink">
          {message ?? `The run stopped while ${at}.`} Everything finished before that point is saved.
        </p>
        <Button className="mt-2.5" size="sm" onClick={onResume} disabled={busy}>
          <RotateCw aria-hidden />Resume from there
        </Button>
      </div>
    </div>
  )
}

/* ── Dispatcher ─────────────────────────────────────────────────────────────── */

export function TurnView({
  turn, busy, files, onApprove, onCustomize, onOpenFile, onShowFiles, onDownload,
}: {
  turn: Turn
  busy: boolean
  files: Record<string, string>
  onApprove: () => void
  onCustomize: () => void
  onOpenFile: (p: string) => void
  onShowFiles: () => void
  onDownload: () => void
}) {
  switch (turn.kind) {
    case "user": return <UserTurn text={turn.text} />
    case "analysis": return <AnalysisTurn requirements={turn.requirements} />
    case "approval": return <ApprovalTurn interrupt={turn.interrupt} busy={busy} onApprove={onApprove} onCustomize={onCustomize} />
    case "stack": return <StackTurn stack={turn.stack} source={turn.source} notes={turn.notes} />
    case "plan": return <PlanTurn turn={turn} onOpenFile={onOpenFile} files={files} />
    case "review": return <ReviewTurn turn={turn} />
    case "fix": return <FixTurn files={turn.files} />
    case "verdict": return <VerdictTurn turn={turn} onOpenFile={onOpenFile} onShowFiles={onShowFiles} onDownload={onDownload} />
  }
}

/* ── Copy helpers ───────────────────────────────────────────────────────────── */

function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join("")
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
}

function article(word?: string): string {
  return word && /^[aeiou]/i.test(word) ? "an" : "a"
}
