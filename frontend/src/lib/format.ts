import type { Access, Readiness } from "@/lib/api"
import type { RunRecord } from "@/lib/storage"

export function runTitle(r: RunRecord): string {
  return r.title ?? r.projectName ?? r.prompt.split("\n")[0]
}

export function serverText(r: Readiness | "unreachable" | null, access?: Access): { text: string; bad: boolean } {
  if (r === null) return { text: "Checking the server…", bad: false }
  if (r === "unreachable") return { text: "API unreachable on port 8000", bad: true }
  if (!r.database) return { text: "Server can't reach its database", bad: true }
  if (!r.llm_configured) return { text: "Server has no GOOGLE_API_KEY", bad: true }
  if (!r.workflow) return { text: "Server is starting", bad: true }
  if (access === "key-needed") return { text: "Backend refused the frontend's key", bad: true }
  return { text: "Connected to the server", bad: false }
}
