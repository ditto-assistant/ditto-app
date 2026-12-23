/**
 * Tiny declarative router for simulator REST handlers.
 *
 * Routes here are consulted by mockFetch.ts after every legacy handler and
 * before the request would reach the network, so both fetchDittoAPI callers
 * (which fall back to fetchWithDittoHeaders) and raw fetchWithDittoHeaders
 * callers are answered. Patterns match the URL pathname only; `:name`
 * segments capture one path segment (URI-decoded).
 */

export interface SimulatorReply {
  handled: true
  status: number
  body?: unknown
}

export interface RouteContext {
  params: Record<string, string>
  query: URLSearchParams
  /** Parsed JSON body (FormData passes through untouched), or {}. */
  body: Record<string, unknown>
  /** Request headers, keys lower-cased (the router always sets it). */
  headers?: Record<string, string>
  method: string
  path: string
}

export type RouteHandler = (ctx: RouteContext) => SimulatorReply | unknown

export interface SimulatorRoute {
  method: string
  pattern: string
  handler: RouteHandler
}

export const reply = (body?: unknown, status = 200): SimulatorReply => ({
  handled: true,
  status,
  body,
})

export const noContent = (): SimulatorReply => reply(undefined, 204)

export const failure = (status: number, message: string): SimulatorReply =>
  reply({ error: message, message, status }, status)

export const route = (
  method: string,
  pattern: string,
  handler: RouteHandler
): SimulatorRoute => ({ method, pattern, handler })

const isReply = (value: unknown): value is SimulatorReply =>
  typeof value === "object" &&
  value !== null &&
  (value as { handled?: unknown }).handled === true &&
  typeof (value as { status?: unknown }).status === "number"

function compile(pattern: string): { regex: RegExp; names: string[] } {
  const names: string[] = []
  const source = pattern
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) {
        names.push(segment.slice(1))
        return "([^/]+)"
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    })
    .join("/")
  return { regex: new RegExp(`^${source}/?$`), names }
}

export function parseSimulatorBody(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {}
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body) as unknown
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : {}
    } catch {
      return {}
    }
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const out: Record<string, unknown> = {}
    body.forEach((value, key) => {
      out[key] = value
    })
    return out
  }
  return typeof body === "object" ? (body as Record<string, unknown>) : {}
}

export function createRouter(routes: SimulatorRoute[]) {
  const compiled = routes.map((r) => ({ ...r, ...compile(r.pattern) }))
  return (
    pathWithQuery: string,
    method: string,
    body: unknown,
    headers: Record<string, string> = {}
  ): SimulatorReply | null => {
    const url = new URL(pathWithQuery, "https://simulator.local")
    const upper = method.toUpperCase()
    for (const candidate of compiled) {
      if (candidate.method !== "*" && candidate.method !== upper) continue
      const match = url.pathname.match(candidate.regex)
      if (!match) continue
      const params: Record<string, string> = {}
      candidate.names.forEach((name, index) => {
        params[name] = decodeURIComponent(match[index + 1])
      })
      const result = candidate.handler({
        params,
        query: url.searchParams,
        body: parseSimulatorBody(body),
        headers: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
        ),
        method: upper,
        path: url.pathname,
      })
      return isReply(result) ? result : reply(result)
    }
    return null
  }
}
