/**
 * Network latency and a request log for the offline simulator.
 *
 * The simulator answers API calls in-process, so every request "returns" in
 * the same task and waterfalls that cost a real user a round trip each are
 * invisible. `?simLatency=<ms>` delays every mocked API answer by that many
 * milliseconds (one simulated round trip, requests in parallel as over
 * HTTP/2), and is kept in sessionStorage so a reload keeps it.
 *
 * Every mocked request is recorded on `window.__dittoSimRequests` with its
 * start and end on the `performance.now()` clock, so a probe can read the
 * order and overlap of the requests a cold load makes.
 */

export type SimulatorRequestRecord = {
  path: string
  method: string
  start: number
  end?: number
}

declare global {
  interface Window {
    __dittoSimRequests?: SimulatorRequestRecord[]
  }
}

const STORAGE_KEY = "ditto.simulator.latencyMs"
const MAX_LATENCY_MS = 10_000

function readLatency(): number {
  if (typeof window === "undefined") return 0
  const parse = (raw: string | null): number | undefined => {
    if (raw === null || raw.trim() === "") return undefined
    const value = Number(raw)
    return Number.isFinite(value) && value >= 0
      ? Math.min(value, MAX_LATENCY_MS)
      : undefined
  }
  const fromQuery = parse(
    new URLSearchParams(window.location.search).get("simLatency")
  )
  try {
    if (fromQuery !== undefined) {
      window.sessionStorage.setItem(STORAGE_KEY, String(fromQuery))
      return fromQuery
    }
    return parse(window.sessionStorage.getItem(STORAGE_KEY)) ?? 0
  } catch {
    return fromQuery ?? 0
  }
}

let cached: number | undefined

export function simulatorLatencyMs(): number {
  if (cached === undefined) cached = readLatency()
  return cached
}

/** Test-only: re-read the latency after changing location/sessionStorage. */
export function resetSimulatorLatencyCache(): void {
  cached = undefined
}

/** Start recording one mocked request (the start of its round trip). */
export function beginSimulatorRequest(
  path: string,
  method: string
): SimulatorRequestRecord | undefined {
  if (typeof window === "undefined") return undefined
  const record = {
    path,
    method: method.toUpperCase(),
    start: performance.now(),
  }
  ;(window.__dittoSimRequests ??= []).push(record)
  return record
}

/** Hold a mocked answer for the configured latency, then mark it ended. */
export async function finishSimulatorRequest(
  record: SimulatorRequestRecord | undefined
): Promise<void> {
  const latency = simulatorLatencyMs()
  if (latency > 0)
    await new Promise<void>((resolve) => setTimeout(resolve, latency))
  if (record) record.end = performance.now()
}

/** Forget a record another layer will log (a request passed through). */
export function discardSimulatorRequest(
  record: SimulatorRequestRecord | undefined
): void {
  if (!record || typeof window === "undefined") return
  const log = window.__dittoSimRequests ?? []
  const index = log.lastIndexOf(record)
  if (index >= 0) log.splice(index, 1)
}
