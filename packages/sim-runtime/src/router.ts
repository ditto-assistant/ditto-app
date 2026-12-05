/**
 * An in-page fetch router: `(method, path) -> handler(req, state)`.
 *
 * The router is a closed world. A request no route (and no override) handles
 * is a hard error — `handle()` rejects with `SimUnhandledRequestError` — never
 * a fall-through to a real backend.
 */

import type { SimEventBus } from "./events"
import { beginSimulatorRequest, finishSimulatorRequest } from "./latency"
import { overrideResponse, type SimOverrideRegistry } from "./overrides"

/**
 * A plain fetch function. Not `typeof fetch`: runtimes add static members
 * (Bun's `fetch.preconnect`) that a routed function does not have.
 */
export type FetchFn = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>

export type SimMethod =
  | "GET"
  | "HEAD"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS"
  | "*"

export interface SimRequest {
  method: string
  url: URL
  /** `url.pathname`. */
  path: string
  query: URLSearchParams
  /** `:name` segments, a trailing `*` (as `"*"`), or RegExp named groups. */
  params: Record<string, string>
  headers: Headers
  signal: AbortSignal
  /** The underlying Request. */
  request: Request
  /** Parsed JSON body (`undefined` when there is none). */
  json<T = unknown>(): Promise<T>
  text(): Promise<string>
  /**
   * An SSE Response that streams every `emit()` of these event names until
   * the request is aborted. Needs the router's `events` bus.
   */
  sse(events: string | readonly string[]): Response
}

/**
 * What a handler may return: a `Response`; a `ReadableStream` or async
 * iterable of `SimStreamChunk` (served as SSE); `undefined` (204); or any
 * other value (served as JSON 200).
 */
export type SimHandlerResult = unknown

export type SimRouteHandler<S> = (
  req: SimRequest,
  state: S
) => SimHandlerResult | Promise<SimHandlerResult>

export interface SimRouteInfo {
  method: SimMethod
  pattern: string
}

export interface SimStreamChunk {
  event?: string
  id?: string
  data: unknown
  /** Wait this long (real ms) before sending the chunk. */
  delayMs?: number
}

export class SimUnhandledRequestError extends Error {
  readonly method: string
  readonly path: string
  constructor(method: string, path: string) {
    super(
      `[sim-runtime] unhandled ${method} ${path}: the simulator is a closed world. Add a route or an override for it.`
    )
    this.name = "SimUnhandledRequestError"
    this.method = method
    this.path = path
  }
}

export interface SimRouterOptions<S> {
  /** World state passed to every handler. */
  state: S
  /** Overrides consulted before any route. */
  overrides?: SimOverrideRegistry
  /** Bus behind `req.sse()`. */
  events?: SimEventBus
  /** Resolves relative URLs. Defaults to `location.href`. */
  baseURL?: string
  /** Apply `?simLatency=` / `?simSlow=` and log requests. Default true. */
  latency?: boolean
  /** Called for each unhandled request before the error is thrown. */
  onUnhandled?: (info: { method: string; path: string }) => void
}

export interface SimRouter<S> {
  route(
    method: SimMethod,
    pattern: string | RegExp,
    handler: SimRouteHandler<S>
  ): SimRouter<S>
  get(pattern: string | RegExp, handler: SimRouteHandler<S>): SimRouter<S>
  post(pattern: string | RegExp, handler: SimRouteHandler<S>): SimRouter<S>
  put(pattern: string | RegExp, handler: SimRouteHandler<S>): SimRouter<S>
  patch(pattern: string | RegExp, handler: SimRouteHandler<S>): SimRouter<S>
  delete(pattern: string | RegExp, handler: SimRouteHandler<S>): SimRouter<S>
  /** Answer one request. Rejects with `SimUnhandledRequestError` if unrouted. */
  handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  /** `handle` with fetch's signature. */
  fetch: FetchFn
  /** Whether some route matches (ignores overrides). */
  matches(method: string, path: string): boolean
  /** Registered routes, in match order (for coverage probes). */
  routes(): SimRouteInfo[]
  /** Every request that was not handled, oldest first. */
  unhandled(): ReadonlyArray<{ method: string; path: string }>
  /** The world state handlers see. */
  state(): S
}

type CompiledRoute<S> = {
  method: SimMethod
  pattern: string
  regex: RegExp
  keys: string[]
  handler: SimRouteHandler<S>
}

function compile(pattern: string | RegExp): { regex: RegExp; keys: string[] } {
  if (pattern instanceof RegExp)
    return {
      regex: new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, "")),
      keys: [],
    }
  const keys: string[] = []
  const source = pattern
    .split("/")
    .map((segment, index, all) => {
      if (segment === "*" && index === all.length - 1) {
        keys.push("*")
        return "(.*)"
      }
      if (segment.startsWith(":")) {
        keys.push(segment.slice(1))
        return "([^/]+)"
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    })
    .join("/")
  return { regex: new RegExp(`^${source}$`), keys }
}

const encoder = new TextEncoder()

function sseFrame(chunk: SimStreamChunk): Uint8Array {
  let frame = ""
  if (chunk.id !== undefined) frame += `id: ${chunk.id}\n`
  if (chunk.event !== undefined) frame += `event: ${chunk.event}\n`
  const data =
    typeof chunk.data === "string" ? chunk.data : JSON.stringify(chunk.data)
  for (const line of data.split("\n")) frame += `data: ${line}\n`
  return encoder.encode(`${frame}\n`)
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache",
}

/** A JSON Response. */
export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  })
}

/**
 * An SSE Response from scripted chunks (a token timeline). Each chunk's
 * `delayMs` is waited before it is sent.
 */
export function sse(
  source: Iterable<SimStreamChunk> | AsyncIterable<SimStreamChunk>,
  init: ResponseInit & { signal?: AbortSignal } = {}
): Response {
  const { signal, ...responseInit } = init
  const iterator: Iterator<SimStreamChunk> | AsyncIterator<SimStreamChunk> =
    Symbol.asyncIterator in source
      ? source[Symbol.asyncIterator]()
      : source[Symbol.iterator]()
  let cancelled = false
  let iteratorClosed = false
  // Close the source when the stream stops early (cancel, abort, error), so a
  // generator's `finally` runs and whatever it holds is released.
  // `return()` is fired, not awaited: on an async generator with a pending
  // `next()` it queues behind that step, so awaiting it would leave the
  // reader's `cancel()` hanging until the source produces again.
  const closeIterator = () => {
    if (iteratorClosed) return
    iteratorClosed = true
    try {
      void Promise.resolve(iterator.return?.()).catch(() => {})
    } catch {
      // A sync iterator's return() threw; nothing left to release.
    }
  }
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (!cancelled) {
          const result = await iterator.next()
          if (result.done) {
            iteratorClosed = true
            break
          }
          const chunk = result.value
          if (cancelled || signal?.aborted) break
          if (chunk.delayMs && chunk.delayMs > 0)
            await new Promise((resolve) => setTimeout(resolve, chunk.delayMs))
          if (cancelled || signal?.aborted) break
          controller.enqueue(sseFrame(chunk))
        }
        if (!cancelled) controller.close()
      } catch (error) {
        if (!cancelled) controller.error(error)
      } finally {
        closeIterator()
      }
    },
    cancel() {
      cancelled = true
      closeIterator()
    },
  })
  return new Response(stream, {
    ...responseInit,
    status: responseInit.status ?? 200,
    headers: { ...SSE_HEADERS, ...(responseInit.headers ?? {}) },
  })
}

function isAsyncIterable(
  value: unknown
): value is AsyncIterable<SimStreamChunk> {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      "function"
  )
}

function toResponse(result: unknown, signal: AbortSignal): Response {
  if (result instanceof Response) return result
  if (result === undefined) return new Response(null, { status: 204 })
  if (typeof ReadableStream !== "undefined" && result instanceof ReadableStream)
    return new Response(result as ReadableStream<Uint8Array>, {
      headers: SSE_HEADERS,
    })
  if (isAsyncIterable(result)) return sse(result, { signal })
  return json(result)
}

function decodeParams(
  match: RegExpExecArray,
  keys: string[]
): Record<string, string> | null {
  const params: Record<string, string> = { ...(match.groups ?? {}) }
  try {
    keys.forEach((key, i) => {
      params[key] = decodeURIComponent(match[i + 1] ?? "")
    })
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
  return params
}

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      // A long-lived signal must not collect one listener per delay.
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal.addEventListener("abort", onAbort, { once: true })
  })

export function createRouter<S>(options: SimRouterOptions<S>): SimRouter<S> {
  const table: CompiledRoute<S>[] = []
  const misses: Array<{ method: string; path: string }> = []

  const find = (method: string, path: string) => {
    for (const route of table) {
      if (route.method !== "*" && route.method !== method) continue
      const match = route.regex.exec(path)
      if (!match) continue
      const params = decodeParams(match, route.keys)
      // A malformed percent-encoding (e.g. `%ED%A0%80`) is no match, so the
      // request is reported as unhandled instead of escaping as a URIError.
      if (!params) continue
      return { route, params }
    }
    return null
  }

  const resolveURL = (raw: string) =>
    new URL(
      raw,
      options.baseURL ?? globalThis.location?.href ?? "http://simulator.local/"
    )

  const router: SimRouter<S> = {
    route(method, pattern, handler) {
      const { regex, keys } = compile(pattern)
      table.push({
        method: method.toUpperCase() as SimMethod,
        pattern: String(pattern),
        regex,
        keys,
        handler,
      })
      return router
    },
    get: (pattern, handler) => router.route("GET", pattern, handler),
    post: (pattern, handler) => router.route("POST", pattern, handler),
    put: (pattern, handler) => router.route("PUT", pattern, handler),
    patch: (pattern, handler) => router.route("PATCH", pattern, handler),
    delete: (pattern, handler) => router.route("DELETE", pattern, handler),
    matches: (method, path) =>
      find(method.toUpperCase(), resolveURL(path).pathname) !== null,
    routes: () => table.map(({ method, pattern }) => ({ method, pattern })),
    unhandled: () => misses.slice(),
    state: () => options.state,
    fetch: (input, init) => router.handle(input, init),
    async handle(input, init) {
      const request =
        input instanceof Request && init === undefined
          ? input
          : new Request(
              input instanceof Request
                ? input
                : resolveURL(input instanceof URL ? input.href : input).href,
              init
            )
      const url = new URL(request.url)
      const method = request.method.toUpperCase()
      const pathAndQuery = url.pathname + url.search
      const signal = request.signal
      const override = options.overrides?.match(pathAndQuery, method) ?? null
      const found = override ? null : find(method, url.pathname)
      if (!override && !found) {
        const miss = { method, path: pathAndQuery }
        misses.push(miss)
        options.onUnhandled?.(miss)
        console.error(
          new SimUnhandledRequestError(method, pathAndQuery).message
        )
        throw new SimUnhandledRequestError(method, pathAndQuery)
      }

      const record =
        options.latency === false
          ? undefined
          : beginSimulatorRequest(pathAndQuery, method)
      let response: Response
      try {
        if (override) {
          if (override.delayMs && override.delayMs > 0)
            await delay(override.delayMs, signal)
          response = overrideResponse(override)
        } else {
          const { route, params } = found!
          const req: SimRequest = {
            method,
            url,
            path: url.pathname,
            query: url.searchParams,
            params,
            headers: request.headers,
            signal,
            request,
            async json<T>() {
              const text = await request.clone().text()
              return (text ? JSON.parse(text) : undefined) as T
            },
            text: () => request.clone().text(),
            sse(events) {
              const bus = options.events
              if (!bus)
                throw new Error(
                  "[sim-runtime] req.sse() needs the router's events bus"
                )
              const names = new Set(
                typeof events === "string" ? [events] : events
              )
              let off: (() => void) | undefined
              const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                  off = bus.on("*", (event, payload) => {
                    if (names.has(event))
                      controller.enqueue(
                        sseFrame({ event, data: payload ?? null })
                      )
                  })
                  signal.addEventListener(
                    "abort",
                    () => {
                      off?.()
                      try {
                        controller.close()
                      } catch {
                        // Already closed.
                      }
                    },
                    { once: true }
                  )
                },
                cancel() {
                  off?.()
                },
              })
              return new Response(stream, { headers: SSE_HEADERS })
            },
          }
          response = toResponse(await route.handler(req, options.state), signal)
        }
      } catch (error) {
        // A rejected handler or override delay still ends its record, so it
        // never counts as in flight (and blocks `ready()`) forever.
        if (record && record.end === undefined) {
          record.end = performance.now()
          if (signal.aborted) record.aborted = true
        }
        throw error
      }
      await finishSimulatorRequest(record, signal)
      return response
    },
  }
  return router
}

export interface InstallFetchRouterOptions {
  /** Where to patch `fetch`. Defaults to `globalThis`. */
  target?: { fetch: FetchFn }
  /**
   * Requests the router does not own (e.g. dev-server assets or an allowed
   * font host). They go to the real fetch. Everything else is routed, and an
   * unrouted request rejects.
   */
  passthrough?: (url: URL, request: Request) => boolean
}

/**
 * Route `fetch` through `router`. Returns a function that restores the
 * original `fetch`.
 */
export function installFetchRouter<S>(
  router: SimRouter<S>,
  options: InstallFetchRouterOptions = {}
): () => void {
  const target = options.target ?? (globalThis as { fetch: FetchFn })
  const original = target.fetch
  const routed: FetchFn = (input, init) => {
    const request =
      input instanceof Request && init === undefined
        ? input
        : new Request(
            input instanceof Request
              ? input
              : new URL(
                  input instanceof URL ? input.href : input,
                  globalThis.location?.href ?? "http://simulator.local/"
                ).href,
            init
          )
    if (options.passthrough?.(new URL(request.url), request))
      return original.call(target, request)
    return router.handle(request)
  }
  target.fetch = routed
  return () => {
    if (target.fetch === routed) target.fetch = original
  }
}
