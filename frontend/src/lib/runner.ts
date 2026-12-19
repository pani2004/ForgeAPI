// In-flight workflow requests, kept outside React so switching runs never cancels one
// and StrictMode double-effects can't send a request twice.

import { useSyncExternalStore } from "react"

import { ApiError } from "@/lib/api"

type Entry = { since: number }

const inflight = new Map<string, Entry>()
const errors = new Map<string, ApiError>()
const watching = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function notify() {
  version++
  listeners.forEach((l) => l())
}

/** Resolves true when the request succeeded; failures are kept per run for the UI to show. */
export async function runAction(threadId: string, action: () => Promise<unknown>): Promise<boolean> {
  if (inflight.has(threadId)) return false
  inflight.set(threadId, { since: Date.now() })
  errors.delete(threadId)
  notify()
  try {
    await action()
    return true
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(String(err), 0)
    if (e.status === 409) watching.add(threadId) // someone else is running it: follow along
    else errors.set(threadId, e)
    return false
  } finally {
    inflight.delete(threadId)
    notify()
  }
}

export function stopWatching(threadId: string) {
  if (watching.delete(threadId)) notify()
}

export function errorFor(threadId: string): ApiError | null {
  return errors.get(threadId) ?? null
}

export function clearError(threadId: string) {
  if (errors.delete(threadId)) notify()
}

/** Drop everything kept for a run removed from the list (an in-flight request still finishes). */
export function forgetRun(threadId: string) {
  const changed = errors.delete(threadId) || watching.delete(threadId)
  if (changed) notify()
}

export function useRunner(threadId: string | null) {
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
  return {
    version: v,
    busy: threadId ? inflight.has(threadId) : false,
    since: threadId ? (inflight.get(threadId)?.since ?? null) : null,
    error: threadId ? (errors.get(threadId) ?? null) : null,
    watching: threadId ? watching.has(threadId) : false,
  }
}
