import type { RunState, StackInterrupt } from "@/lib/api"
import type { RunOutcome } from "@/lib/storage"

export type StationState = "done" | "working" | "waiting" | "stopped" | "held" | "not-reached"

export type Station = {
  id: "analyze" | "stack" | "plan" | "generate" | "review"
  name: string
  state: StationState
  detail?: string
}

export type Snapshot = {
  values: RunState
  next: string[]
  interrupt: StackInterrupt | null
}

/** Where the run is, derived only from checkpointed state plus whether a request is in flight. */
export function deriveStations(snap: Snapshot, busy: boolean): Station[] {
  const v = snap.values
  const plan = v.plan ?? []
  const stepIndex = v.current_step_index ?? 0
  const iteration = v.review_iteration ?? 0
  const finished = snap.next.length === 0 && Boolean(v.review_passed || v.review_exhausted)

  const doneFlags = {
    analyze: Boolean(v.requirements),
    stack: Boolean(v.user_stack),
    plan: plan.length > 0,
    generate: plan.length > 0 && stepIndex >= plan.length,
    review: finished,
  }

  const stack = v.user_stack
  const details: Record<Station["id"], string | undefined> = {
    analyze: v.requirements?.project_type ? `${v.requirements.project_type} API` : undefined,
    stack: stack ? [stack.framework, stack.database, stack.orm].filter(Boolean).join(", ") : undefined,
    plan: plan.length ? `${plan.length} steps` : undefined,
    generate: plan.length ? `step ${Math.min(stepIndex, plan.length)} of ${plan.length}` : undefined,
    review: iteration
      ? v.review_passed
        ? `accepted at review ${iteration}`
        : v.review_exhausted
          ? `unresolved after review ${iteration}`
          : `review ${iteration} found issues, fixing`
      : undefined,
  }

  const names: Record<Station["id"], string> = {
    analyze: "Analyze request",
    stack: "Approve stack",
    plan: "Plan the build",
    generate: "Generate code",
    review: "Review and fix",
  }

  const order: Station["id"][] = ["analyze", "stack", "plan", "generate", "review"]
  // A failed review loops back through the generator in "fix" mode. The plan index stays
  // at plan.length then, so "generate" remains done and "review" is the active station.
  const current = order.find((id) => !doneFlags[id])

  return order.map((id) => {
    let state: StationState = doneFlags[id] ? "done" : "not-reached"
    if (id === "review" && finished && v.review_exhausted && !v.review_passed) state = "held"
    if (id === current && !finished) {
      if (snap.interrupt) state = "waiting"
      else if (busy) state = "working"
      else if (snap.next.length > 0) state = "stopped"
    }
    return { id, name: names[id], state, detail: details[id] }
  })
}

export function outcomeOf(snap: Snapshot, busy: boolean): RunOutcome {
  const v = snap.values
  if (snap.interrupt) return "waiting"
  if (busy) return "running"
  if (snap.next.length === 0 && v.review_passed) return "accepted"
  if (snap.next.length === 0 && v.review_exhausted) return "hold"
  return "stopped"
}

export const outcomeLabel: Record<RunOutcome, string> = {
  running: "Working",
  waiting: "Needs your stack decision",
  stopped: "Stopped — can resume",
  accepted: "Accepted",
  hold: "Hold — unresolved findings",
}
