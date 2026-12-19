// Browser-local persistence: the list of runs started from this browser and UI preferences.
// The backend has no "list my runs" endpoint, so this list is the index.
//
// Every access is guarded: storage can be disabled (privacy modes, embedded webviews), full
// (QuotaExceededError), or hold data written by an older version or edited by hand.

const RUNS_STORAGE = "forgeapi.runs"
/** Plenty for a personal workbench; past this the oldest finished runs are dropped first. */
const MAX_RUNS = 500

export type RunOutcome = "running" | "waiting" | "stopped" | "accepted" | "hold"
const OUTCOMES = new Set<RunOutcome>(["running", "waiting", "stopped", "accepted", "hold"])

export type RunRecord = {
  threadId: string
  prompt: string
  createdAt: string
  projectName?: string
  /** Name the user gave the run; overrides the project name. */
  title?: string
  outcome?: RunOutcome
}

export function readItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Returns false when the browser refused to store the value. */
export function writeItem(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

// Older versions kept an API key here; the frontend server supplies it now.
writeItem("forgeapi.apiKey", null)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v.length > 0 ? v.slice(0, max) : undefined
}

function toRecord(raw: unknown): RunRecord | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const threadId = typeof r.threadId === "string" ? r.threadId.toLowerCase() : ""
  if (!UUID_RE.test(threadId)) return null
  const created = typeof r.createdAt === "string" && !Number.isNaN(Date.parse(r.createdAt))
    ? r.createdAt
    : new Date(0).toISOString()
  return {
    threadId,
    prompt: str(r.prompt, 20_000) ?? "Untitled run",
    createdAt: created,
    projectName: str(r.projectName, 200),
    title: str(r.title, 120),
    outcome: OUTCOMES.has(r.outcome as RunOutcome) ? (r.outcome as RunOutcome) : undefined,
  }
}

export function loadRuns(): RunRecord[] {
  try {
    const parsed: unknown = JSON.parse(readItem(RUNS_STORAGE) ?? "[]")
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const runs: RunRecord[] = []
    for (const item of parsed) {
      const rec = toRecord(item)
      if (rec && !seen.has(rec.threadId)) {
        seen.add(rec.threadId)
        runs.push(rec)
      }
    }
    return runs
  } catch {
    return []
  }
}

/** Keeps every run up to MAX_RUNS; beyond that, drops the oldest finished ones first. */
function trim(runs: RunRecord[]): RunRecord[] {
  if (runs.length <= MAX_RUNS) return runs
  const active = (r: RunRecord) => r.outcome === "running" || r.outcome === "waiting"
  const drop = new Set(
    runs
      .filter((r) => !active(r))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .slice(0, runs.length - MAX_RUNS)
      .map((r) => r.threadId),
  )
  return runs.filter((r) => !drop.has(r.threadId))
}

/** Returns false when the list couldn't be saved (storage full or disabled). */
export function saveRuns(runs: RunRecord[]): boolean {
  return writeItem(RUNS_STORAGE, JSON.stringify(trim(runs)))
}
