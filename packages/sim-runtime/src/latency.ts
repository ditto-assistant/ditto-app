/**
 * Network latency and a request log for an in-page simulator.
 *
 * The simulator answers API calls in-process, so every request "returns" in
 * the same task and waterfalls that cost a real user a round trip each are
 * invisible. `?simLatency=<ms>` delays every mocked API answer by that many
 * milliseconds (one simulated round trip, requests in parallel as over
 * HTTP/2), and is kept in sessionStorage so a reload keeps it.
 *
 * `?simSlow=<path substring>:<ms>[,<substring>:<ms>…]` adds an extra delay to
 * only the requests whose path contains the substring (a trailing `$` matches
 * the end of the path instead; kept in sessionStorage
 * like `simLatency`), so a probe can hold one response — the chat list, say —
 * and see what else waits on it.
 *
 * Every mocked request is recorded on `window.__dittoSimRequests` with its
 * start and end on the `performance.now()` clock, so a probe can read the
 * order and overlap of the requests a cold load makes. The log is complete by
 * default (benchmarks treat it as the corpus, and probes slice it by index);
 * a long-lived page can opt in to a cap with `setSimulatorRequestLogLimit`.
 */

export type SimulatorRequestRecord = {
  /**
   * Monotonic per-page sequence number (1, 2, …). Unlike an array index it
   * stays valid when a capped log drops old records, so use it as a cursor
   * (`simulatorRequestsSince`).
   */
  seq?: number
  path: string
  method: string
  start: number
  end?: number
  aborted?: boolean
  /** Decoded logical JSON bytes, not actual wire transfer. Opt-in simWire=1. */
  bodyBytes?: number
  serializeMs?: number
  jsonParseMs?: number
  validationMs?: number
  /** Instrumentation coverage failure; never an application HTTP error. */
  measurementError?: string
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

const SLOW_STORAGE_KEY = "ditto.simulator.slowPaths"

type SlowPath = { match: string; ms: number }

function parseSlowPaths(raw: string | null): SlowPath[] | undefined {
  if (raw === null) return undefined
  const rules: SlowPath[] = []
  for (const part of raw.split(",")) {
    const at = part.lastIndexOf(":")
    if (at <= 0) continue
    const match = part.slice(0, at).trim()
    const ms = Number(part.slice(at + 1))
    if (match && Number.isFinite(ms) && ms > 0)
      rules.push({ match, ms: Math.min(ms, MAX_LATENCY_MS * 3) })
  }
  return rules
}

function readSlowPaths(): SlowPath[] {
  if (typeof window === "undefined") return []
  const raw = new URLSearchParams(window.location.search).get("simSlow")
  try {
    if (raw !== null) {
      window.sessionStorage.setItem(SLOW_STORAGE_KEY, raw)
      return parseSlowPaths(raw) ?? []
    }
    return parseSlowPaths(window.sessionStorage.getItem(SLOW_STORAGE_KEY)) ?? []
  } catch {
    return parseSlowPaths(raw) ?? []
  }
}

let cachedSlow: SlowPath[] | undefined

/** Extra delay for one request path from `?simSlow=` (0 when none match). */
export function simulatorSlowPathMs(path: string): number {
  cachedSlow ??= readSlowPaths()
  let ms = 0
  const bare = path.split("?")[0]
  for (const rule of cachedSlow) {
    const hit = rule.match.endsWith("$")
      ? bare.endsWith(rule.match.slice(0, -1))
      : path.includes(rule.match)
    if (hit) ms = Math.max(ms, rule.ms)
  }
  return ms
}

export function simulatorLatencyMs(): number {
  if (cached === undefined) cached = readLatency()
  return cached
}

/** Test-only: re-read the latency after changing location/sessionStorage. */
export function resetSimulatorLatencyCache(): void {
  cached = undefined
  cachedSlow = undefined
  requestLogLimit = undefined
  droppedRequests = 0
}

/**
 * Set the simulated round trip at runtime (the control API's `latency(ms)`).
 * Kept in sessionStorage like `?simLatency=`, so a reload keeps it.
 */
export function setSimulatorLatencyMs(ms: number): void {
  const value =
    Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MAX_LATENCY_MS) : 0
  cached = value
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.setItem(STORAGE_KEY, String(value))
  } catch {
    // Kept in memory for this page.
  }
}

/**
 * Replace the per-path delays at runtime, in the `?simSlow=` format
 * (`<substring>:<ms>[,…]`; a trailing `$` anchors to the end of the path).
 * An empty string clears them.
 */
export function setSimulatorSlowPaths(spec: string): void {
  cachedSlow = parseSlowPaths(spec) ?? []
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.setItem(SLOW_STORAGE_KEY, spec)
  } catch {
    // Kept in memory for this page.
  }
}

/** Requests started but not yet answered (nor aborted). */
export function simulatorInFlightRequests(): SimulatorRequestRecord[] {
  if (typeof window === "undefined") return []
  return (window.__dittoSimRequests ?? []).filter(
    (record) => record.end === undefined && !record.aborted
  )
}

/** Start recording one mocked request (the start of its round trip). */
export function beginSimulatorRequest(
  path: string,
  method: string
): SimulatorRequestRecord | undefined {
  if (typeof window === "undefined") return undefined
  const record: SimulatorRequestRecord = {
    seq: ++requestSeq,
    path,
    method: method.toUpperCase(),
    start: performance.now(),
  }
  requestWireOptions.set(record, simulatorWireOptions())
  const log = (window.__dittoSimRequests ??= [])
  log.push(record)
  if (requestLogLimit !== undefined) trimSimulatorRequestLog(log)
  return record
}

let requestSeq = 0
let requestLogLimit: number | undefined
let droppedRequests = 0

/**
 * Opt in to bounding `window.__dittoSimRequests` at `limit` records (`null`
 * restores the default, an unbounded log). Past the limit the oldest
 * finished records are dropped; in-flight ones are always kept, since
 * `ready()` and probes read them.
 *
 * Off by default: probes slice the log by index and benchmarks read it as
 * the complete request corpus, and both would silently lose records. A page
 * that enables it should read with `simulatorRequestsSince(seq)` and check
 * `simulatorDroppedRequestCount()` before treating the log as complete.
 */
export function setSimulatorRequestLogLimit(limit: number | null): void {
  if (limit !== null && (!Number.isInteger(limit) || limit < 1))
    throw new RangeError(
      `[sim-runtime] request log limit must be a positive integer, got ${limit}`
    )
  requestLogLimit = limit ?? undefined
  if (requestLogLimit !== undefined && typeof window !== "undefined") {
    const log = window.__dittoSimRequests
    if (log) trimSimulatorRequestLog(log)
  }
}

/** How many finished records a capped log has dropped on this page. */
export function simulatorDroppedRequestCount(): number {
  return droppedRequests
}

/** The `seq` of the newest recorded request (0 before the first one). */
export function simulatorRequestCursor(): number {
  return requestSeq
}

/** Records started after `cursor` (a `seq` from `simulatorRequestCursor`). */
export function simulatorRequestsSince(
  cursor: number
): SimulatorRequestRecord[] {
  if (typeof window === "undefined") return []
  return (window.__dittoSimRequests ?? []).filter(
    (record) => (record.seq ?? 0) > cursor
  )
}

function trimSimulatorRequestLog(log: SimulatorRequestRecord[]): void {
  const limit = requestLogLimit
  if (limit === undefined || log.length <= limit) return
  // Trim to 90 %, in one in-place pass, so a full log is not rescanned on
  // every request.
  let excess = log.length - Math.max(1, Math.floor(limit * 0.9))
  let write = 0
  for (const entry of log) {
    if (excess > 0 && (entry.end !== undefined || entry.aborted)) {
      excess--
      droppedRequests++
      continue
    }
    log[write++] = entry
  }
  log.length = write
}

// Requests whose latency was already waited before their answer was built,
// with how long that wait was.
const latencyWaited = new WeakMap<SimulatorRequestRecord, number>()

/** The path a request is recorded under, as mockFetch records it. */
export function simulatorRequestPath(raw: string): string {
  const parsed = new URL(raw, "https://simulator.local")
  return parsed.pathname + parsed.search
}

/** Whether this request already waited out its latency. */
export function simulatorLatencyWasPaid(
  record: SimulatorRequestRecord | undefined
): boolean {
  return !!record && latencyWaited.has(record)
}

/** How long this request waited before its answer was built (0 if never). */
export function simulatorLatencyWaitedMs(
  record: SimulatorRequestRecord | undefined
): number {
  return (record && latencyWaited.get(record)) ?? 0
}

/**
 * Under the benchmark transport (simWire=1), wait out a request's latency
 * before its mocked answer is built, then let finishSimulatorRequest add only
 * the transfer time.
 *
 * A server builds its answer after the request arrives, off this thread, and
 * the client sees it a round trip later. Built at send time, large mocked
 * answers run in the caller's task, or in the tasks right after it, ahead of
 * the next paint, so a throttled interaction waits on simulator-only work.
 * Without simWire this does nothing, so ordinary simulator use and tests are
 * unchanged.
 *
 * `alreadyWaitedMs` is latency another layer waited for this round trip: a
 * request one mock layer forwards to another gets a new record, possibly under
 * a different path, and waits only what its own latency exceeds that by.
 */
export async function awaitSimulatorLatency(
  record: SimulatorRequestRecord | undefined,
  signal?: AbortSignal | null,
  alreadyWaitedMs = 0
): Promise<void> {
  if (!record || !simulatorWireOptions(record).enabled) return
  const latency = simulatorLatencyMs() + simulatorSlowPathMs(record.path)
  latencyWaited.set(record, Math.max(latency, alreadyWaitedMs))
  await waitSimulatorDelay(
    record,
    latency - alreadyWaitedMs,
    signal,
    // With nothing waited yet, the answer is still built in a later task, as
    // a real response arrives in one.
    alreadyWaitedMs <= 0
  )
}

async function waitSimulatorDelay(
  record: SimulatorRequestRecord | undefined,
  delay: number,
  signal: AbortSignal | null | undefined,
  alwaysYield = false
): Promise<void> {
  const options = simulatorWireOptions(record)
  const abortSignal = options.enabled ? signal : undefined
  const markAbort = () => {
    if (record) {
      record.aborted = true
      record.end = performance.now()
    }
    return abortSignal?.reason ?? new DOMException("Aborted", "AbortError")
  }
  if (abortSignal?.aborted) throw markAbort()
  if (delay > 0 || alwaysYield)
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer)
        reject(markAbort())
      }
      const timer = setTimeout(
        () => {
          abortSignal?.removeEventListener("abort", onAbort)
          resolve()
        },
        Math.max(0, delay)
      )
      abortSignal?.addEventListener("abort", onAbort, { once: true })
    })
}

/** Hold a mocked answer for the configured latency, then mark it ended. */
export async function finishSimulatorRequest(
  record: SimulatorRequestRecord | undefined,
  signal?: AbortSignal | null
): Promise<void> {
  // The opt-in benchmark transport follows fetch cancellation. Keeping a
  // giant virtual response alive after scope changes would create a false leak.
  const bps = simulatorWireOptions(record).bytesPerSecond
  // Latency waited before the answer was built is not waited again.
  const paid = simulatorLatencyWasPaid(record)
  const latency =
    (paid
      ? 0
      : simulatorLatencyMs() +
        (record ? simulatorSlowPathMs(record.path) : 0)) +
    (bps > 0 && record?.bodyBytes ? (record.bodyBytes / bps) * 1000 : 0)
  await waitSimulatorDelay(record, latency, signal)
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

/** Explicit benchmark transport: encode before virtual transfer, decode after it.
 * This models per-request throughput; it is not a shared-link bandwidth model.
 * Kept separate from real CDP asset transfer and from schema validation.
 */
type WireOptions = { enabled: boolean; bytesPerSecond: number }
const requestWireOptions = new WeakMap<SimulatorRequestRecord, WireOptions>()
export function simulatorWireOptions(
  record?: SimulatorRequestRecord
): WireOptions {
  const snapshot = record && requestWireOptions.get(record)
  if (snapshot) return snapshot
  if (typeof window === "undefined")
    return { enabled: false, bytesPerSecond: 0 }
  const params = new URLSearchParams(window.location.search)
  const bps = Number(params.get("simBytesPerSecond") ?? "0")
  return {
    enabled: params.get("simWire") === "1",
    bytesPerSecond: Number.isFinite(bps) && bps > 0 ? bps : 0,
  }
}

export function encodeSimulatorBody(
  record: SimulatorRequestRecord | undefined,
  body: unknown
): string | undefined {
  if (!record || !simulatorWireOptions(record).enabled || body === undefined)
    return undefined
  const start = performance.now()
  const text = JSON.stringify(body)
  record.serializeMs = performance.now() - start
  record.bodyBytes = simulatorUTF8ByteLength(text)
  return text
}

// Count with bounded scratch space. Encoding the whole string into another
// response-sized buffer would inflate the memory peak we are measuring.
let byteCounter: Uint8Array | undefined
export function simulatorUTF8ByteLength(text: string): number {
  const encoder = new TextEncoder()
  const scratch = (byteCounter ??= new Uint8Array(64 * 1024))
  let read = 0
  let bytes = 0
  while (read < text.length) {
    const chunk = encoder.encodeInto(text.slice(read), scratch)
    read += chunk.read
    bytes += chunk.written
  }
  return bytes
}

const responseBodyBytes = new WeakMap<Response, number>()
export function registerSimulatorResponseBodyBytes(
  response: Response,
  bytes: number
): Response {
  responseBodyBytes.set(response, bytes)
  return response
}
/** JSON response metadata is computed at construction, without cloning bodies. */
export function simulatorJSONResponse(
  body: unknown,
  init: ResponseInit = {}
): Response {
  const text = body === undefined ? undefined : JSON.stringify(body)
  const response = new Response(text ?? null, {
    ...init,
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })
  return registerSimulatorResponseBodyBytes(
    response,
    text === undefined ? 0 : simulatorUTF8ByteLength(text)
  )
}

export function simulatorResponseBodyBytes(response: Response) {
  return responseBodyBytes.get(response)
}

export function decodeSimulatorBody(
  record: SimulatorRequestRecord | undefined,
  text: string | undefined,
  fallback: unknown
): unknown {
  if (text === undefined) return fallback
  const start = performance.now()
  const body: unknown = JSON.parse(text)
  if (record) record.jsonParseMs = performance.now() - start
  return body
}

const responseRecords = new WeakMap<Response, SimulatorRequestRecord>()
export function associateSimulatorResponse(
  response: Response,
  record: SimulatorRequestRecord | undefined
) {
  if (record) responseRecords.set(response, record)
}
export function parseSimulatorResponseText(
  response: Response,
  text: string
): unknown {
  const record = responseRecords.get(response)
  const start = performance.now()
  const value: unknown = JSON.parse(text)
  if (record && simulatorWireOptions(record).enabled)
    record.jsonParseMs = performance.now() - start
  return value
}
