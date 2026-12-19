// Typed client for the ForgeAPI backend. Error messages say what failed and what to do next.

const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? ""

export type Stack = {
  framework: string
  database?: string
  orm?: string
  auth?: string
  docker?: boolean
  extras?: string[]
}

export type PlanStep = {
  step_number: number
  title: string
  description: string
  files: string[]
}

export type Severity = "low" | "medium" | "high"

export type Issue = {
  severity: Severity
  file: string
  issue: string
  suggestion: string
}

export type Requirements = {
  project_type?: string
  needs_crud?: boolean
  needs_auth?: boolean
  needs_payment?: boolean
  missing_info?: string[]
  summary?: string
}

export type RunState = {
  user_prompt?: string
  thread_id?: string
  requirements?: Requirements
  needs_clarification?: boolean
  recommended_stack?: Stack
  clarification_questions?: string[]
  user_stack?: Stack
  user_notes?: string
  project_name?: string
  plan?: PlanStep[]
  current_step_index?: number
  generated_files?: Record<string, string>
  project_path?: string
  review_passed?: boolean
  review_feedback?: Issue[]
  review_iteration?: number
  review_exhausted?: boolean
  current_phase?: string
  messages?: string[]
}

export type StackInterrupt = {
  type: "stack_approval"
  message: string
  recommended_stack: Stack
  clarification_questions: string[]
  requirements?: Requirements
}

export type RunResponse = {
  thread_id: string
  status: "interrupted" | "completed"
  hitl: boolean
  interrupt?: StackInterrupt
  state: RunState
  done?: boolean
  review_passed?: boolean
  review_exhausted?: boolean
  project_path?: string
}

export type StateResponse = {
  values: RunState
  next: string[]
  interrupt: StackInterrupt | null
  hitl_waiting: boolean
  /** Changes whenever a generated file is added, edited or removed. */
  files_revision?: string
  file_count?: number
}

export type ReviewStatus = "passed" | "exhausted" | "in_progress"

export type Readiness = {
  ready: boolean
  workflow: boolean
  llm_configured: boolean
  database: boolean
}

export class ApiError extends Error {
  status: number
  threadId?: string
  retryable: boolean

  constructor(message: string, status: number, threadId?: string, retryable = false) {
    super(message)
    this.status = status
    this.threadId = threadId
    this.retryable = retryable
  }
}

type ErrorBody = {
  detail?:
    | string
    | { message?: string; thread_id?: string; retryable?: boolean }
    | { msg?: string; loc?: (string | number)[] }[]
}

function describe(status: number, body: ErrorBody, retryAfter: string | null): ApiError {
  const detail = body.detail
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const threadId = detail.thread_id
    const retryable = Boolean(detail.retryable)
    const raw = detail.message ?? ""
    if (status === 502) {
      return new ApiError(
        retryable
          ? "The language model request failed. Progress up to the last finished station is saved; resume the run to continue from there."
          : "The language model refused the request and retrying it as-is won't help. The server log has the provider's reason (for example the key, the model name, or the request itself).",
        status, threadId, retryable,
      )
    }
    if (status === 503 && raw.includes("not configured")) {
      return new ApiError(
        "The server has no language model key. Set GOOGLE_API_KEY in the backend's .env and restart it.",
        status, threadId, false,
      )
    }
    if (status === 503) {
      return new ApiError(`${raw}. The run is saved; resume it once the server recovers.`, status, threadId, retryable)
    }
    return new ApiError(`${raw}. The run is saved at its last finished station.`, status, threadId, retryable)
  }

  if (Array.isArray(detail)) {
    const parts = detail.map((d) => {
      const field = (d.loc ?? []).filter((p) => p !== "body").join(".")
      return field ? `${field}: ${d.msg}` : d.msg
    })
    return new ApiError(`The server rejected the input — ${parts.join("; ")}`, status)
  }

  const text = typeof detail === "string" ? detail : ""
  switch (status) {
    case 401:
      return new ApiError("The backend refused the frontend server's access key. Check API_KEYS in .env and restart the frontend server.", status)
    case 404:
      return new ApiError("The server has no record of this run. It may have been deleted, or it belongs to a different API key.", status)
    case 409:
      return new ApiError("This run is already being worked on. Its progress updates here as stations finish.", status)
    case 429: {
      const minutes = retryAfter ? Math.ceil(Number(retryAfter) / 60) : null
      return new ApiError(
        `This API key has used its hourly run limit.${minutes ? ` Try again in about ${minutes} min.` : ""}`,
        status,
      )
    }
    case 503:
      return new ApiError(`${text || "The server is not ready"}. Try again shortly.`, status)
    default:
      return new ApiError(text ? `${text}.` : `The server answered with HTTP ${status}.`, status)
  }
}

const GET_TIMEOUT_MS = 30_000

/**
 * `timeoutMs: null` for workflow calls: they hold the connection until the run reaches its
 * next pause, which can take many minutes, and progress is followed by polling meanwhile.
 */
async function request<T>(path: string, init: RequestInit = {}, timeoutMs: number | null = GET_TIMEOUT_MS): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body) headers.set("Content-Type", "application/json")
  const controller = new AbortController()
  const timer = timeoutMs === null ? undefined : window.setTimeout(() => controller.abort(), timeoutMs)

  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers, signal: controller.signal })
  } catch {
    window.clearTimeout(timer)
    throw new ApiError(
      controller.signal.aborted
        ? "The server took too long to answer. Check that the backend is running and try again."
        : `Couldn't reach the API${BASE ? ` at ${BASE}` : ""}. Check that the backend is running on port 8000.`,
      0,
    )
  }

  try {
    if (!res.ok) throw describe(res.status, await readJson<ErrorBody>(res).catch(() => ({})), res.headers.get("Retry-After"))
    if (res.status === 204) return undefined as T
    try {
      return await readJson<T>(res)
    } catch {
      throw new ApiError("The server sent a response this app couldn't read. Is something else running on port 8000?", res.status)
    }
  } finally {
    window.clearTimeout(timer)
  }
}

async function readJson<T>(res: Response): Promise<T> {
  return JSON.parse(await res.text()) as T
}

export type Access = "ok" | "key-needed" | "unknown"

export const api = {
  /** /ready answers 503 with the same breakdown when something is down; that is a result, not an error. */
  async ready(): Promise<Readiness> {
    const res = await fetch(`${BASE}/ready`, { signal: AbortSignal.timeout(10_000) })
    const body = await readJson<Partial<Readiness>>(res).catch(() => null)
    if (!body || typeof body.database !== "boolean") throw new ApiError(`Unexpected /ready answer (HTTP ${res.status})`, res.status)
    return { ready: Boolean(body.ready), database: body.database, workflow: Boolean(body.workflow), llm_configured: Boolean(body.llm_configured) }
  },
  /** Whether /api calls get through: the frontend server normally adds the key itself. */
  async access(): Promise<Access> {
    try {
      const res = await fetch(`${BASE}/api/state/00000000-0000-4000-8000-000000000000`)
      return res.status === 401 ? "key-needed" : res.status === 404 || res.ok ? "ok" : "unknown"
    } catch {
      return "unknown"
    }
  },
  start: (prompt: string, threadId: string) =>
    request<RunResponse>("/api/start", { method: "POST", body: JSON.stringify({ prompt, thread_id: threadId }) }, null),
  clarify: (body: { thread_id: string; use_recommended?: boolean; custom_stack?: Stack; notes?: string }) =>
    request<RunResponse>("/api/clarify", { method: "POST", body: JSON.stringify(body) }, null),
  resume: (threadId: string) =>
    request<RunResponse>(`/api/resume/${threadId}`, { method: "POST" }, null),
  /** Poll with includeFiles=false and refetch with files only when files_revision changes. */
  state: (threadId: string, includeFiles = true) =>
    request<StateResponse>(`/api/state/${threadId}${includeFiles ? "" : "?include_files=false"}`),
  remove: (threadId: string) => request<void>(`/api/projects/${threadId}`, { method: "DELETE" }),

  async download(threadId: string): Promise<{ blob: Blob; filename: string; review: ReviewStatus }> {
    const res = await fetch(`${BASE}/api/projects/${threadId}/download`, { signal: AbortSignal.timeout(120_000) }).catch(() => {
      throw new ApiError("Couldn't reach the API to download the project. Check that the backend is running.", 0)
    })
    if (!res.ok) {
      const body = await readJson<ErrorBody>(res).catch(() => ({}))
      throw describe(res.status, body, res.headers.get("Retry-After"))
    }
    const raw = res.headers.get("X-Review-Status")
    const review: ReviewStatus = raw === "passed" || raw === "exhausted" ? raw : "in_progress"
    const disposition = res.headers.get("Content-Disposition") ?? ""
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${threadId}.zip`
    return { blob: await res.blob(), filename, review }
  },
}
