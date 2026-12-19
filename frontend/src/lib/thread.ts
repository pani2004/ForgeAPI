// Turn checkpointed run state into an ordered conversation: what the user asked,
// and what each agent station said back.

import type { Issue, PlanStep, Requirements, Stack, StackInterrupt } from "@/lib/api"
import type { Snapshot } from "@/lib/stations"

export type StepState = "done" | "active" | "pending"

export type Turn =
  | { kind: "user"; text: string }
  | { kind: "analysis"; requirements: Requirements }
  | { kind: "approval"; interrupt: StackInterrupt }
  | { kind: "stack"; stack: Stack; source: "inferred" | "recommended" | "custom"; notes?: string }
  | { kind: "plan"; steps: (PlanStep & { state: StepState })[]; done: number }
  | { kind: "review"; iteration: number; passed: boolean; final: boolean; summary: string }
  | { kind: "fix"; files: number }
  | { kind: "verdict"; passed: boolean; iterations: number; issues: Issue[]; files: number }

export type Activity =
  | { state: "working"; label: string }
  | { state: "waiting" }
  | { state: "stopped"; at: string }
  | { state: "finished" }
  | { state: "idle" }

// Mirrors the backend's review message: "Review iteration N: <STATUS>[ (note)][ — <phase>] — <summary>".
const REVIEW_RE = /^Review iteration (\d+): (PASSED|FAILED)/
const REVIEW_PREFIX_RE =
  /^Review iteration \d+: (?:PASSED|FAILED)(?: \([^)]*\))?(?: — (?:stopping after \d+ iteration\(s\); unresolved issues remain|sending back for fixes))? — /
const FIX_RE = /^\[Step 0\] Apply review feedback — wrote (\d+) file/

export function buildThread(snap: Snapshot, busy: boolean): { turns: Turn[]; activity: Activity } {
  const v = snap.values
  const messages = v.messages ?? []
  const plan = v.plan ?? []
  const stepIndex = v.current_step_index ?? 0
  const files = Object.keys(v.generated_files ?? {}).length
  const turns: Turn[] = []

  if (v.user_prompt) turns.push({ kind: "user", text: v.user_prompt })
  if (v.requirements) turns.push({ kind: "analysis", requirements: v.requirements })

  if (snap.interrupt) {
    turns.push({ kind: "approval", interrupt: snap.interrupt })
  } else if (v.user_stack) {
    const source = messages.some((m) => m.startsWith("Human chose a custom stack"))
      ? "custom"
      : messages.some((m) => m.startsWith("Human approved"))
        ? "recommended"
        : "inferred"
    turns.push({ kind: "stack", stack: v.user_stack, source, notes: v.user_notes || undefined })
  }

  if (plan.length) {
    const done = Math.min(stepIndex, plan.length)
    turns.push({
      kind: "plan",
      done,
      steps: plan.map((s, i) => ({
        ...s,
        state: i < done ? "done" : i === done && busy ? "active" : "pending",
      })),
    })
  }

  // Review and fix rounds, in the order they happened.
  const reviews = messages.filter((m) => REVIEW_RE.test(m)).length
  for (const m of messages) {
    const r = REVIEW_RE.exec(m)
    if (r) {
      const iteration = Number(r[1])
      turns.push({
        kind: "review",
        iteration,
        passed: r[2] === "PASSED",
        final: iteration === reviews,
        summary: REVIEW_PREFIX_RE.test(m) ? m.replace(REVIEW_PREFIX_RE, "").trim() : "",
      })
      continue
    }
    const f = FIX_RE.exec(m)
    if (f) turns.push({ kind: "fix", files: Number(f[1]) })
  }

  const finished = snap.next.length === 0 && Boolean(v.review_passed || v.review_exhausted)
  if (finished) {
    turns.push({
      kind: "verdict",
      passed: Boolean(v.review_passed),
      iterations: v.review_iteration ?? 0,
      issues: v.review_feedback ?? [],
      files,
    })
  }

  return { turns, activity: activityOf(snap, busy, finished) }
}

function activityOf(snap: Snapshot, busy: boolean, finished: boolean): Activity {
  const v = snap.values
  if (finished) return { state: "finished" }
  if (snap.interrupt) return { state: "waiting" }

  const plan = v.plan ?? []
  const stepIndex = v.current_step_index ?? 0
  const last = (v.messages ?? []).at(-1) ?? ""

  let label: string
  if (!v.requirements) label = "Reading your request"
  else if (!v.recommended_stack && !v.user_stack) label = "Choosing a stack"
  else if (!plan.length) label = "Planning the build"
  else if (stepIndex < plan.length) label = `Writing step ${stepIndex + 1} of ${plan.length}: ${plan[stepIndex].title}`
  else if (REVIEW_RE.test(last) && last.includes("FAILED")) label = "Fixing the review findings"
  else label = `Reviewing the code${v.review_iteration ? ` (round ${v.review_iteration + 1})` : ""}`

  if (busy) return { state: "working", label }
  if (snap.next.length) return { state: "stopped", at: label.replace(/^(\w)/, (c) => c.toLowerCase()) }
  return { state: "idle" }
}
