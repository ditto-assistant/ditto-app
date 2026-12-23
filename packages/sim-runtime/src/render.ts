/**
 * Third-party surface renders, mounted at simulator paths.
 *
 * When a demo flow leaves the app (to a hosted checkout, a team-chat
 * message, a pull request, an email), the simulator serves a static,
 * fictional-data render at `/__ditto_sim/render/<kind>?…` instead of the real
 * site, and the recorder navigates to it like any other page:
 *
 *   import { renderRoute } from "@heyditto/sim-runtime/render"
 *   await scene.goto(renderRoute("stripe-checkout", { amount: "$1,280.00" }))
 *
 * The templates live in `@heyditto/sim-renders`; this module only builds and
 * parses the route and serves whatever `RenderHandler` it is given, so the
 * runtime keeps no dependencies.
 */

export const RENDER_ROUTE_PREFIX = "/__ditto_sim/render/"

/**
 * Turns a render's kind and the HTML for it, or undefined for an unknown kind
 * (404). Throwing means bad parameters (400).
 */
export type RenderHandler = (
  kind: string,
  query: URLSearchParams
) => string | undefined

const KIND = /^[a-z0-9][a-z0-9-]*$/

/** One query value: strings, numbers and booleans as is, the rest as JSON. */
function encode(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  return JSON.stringify(value)
}

/**
 * The simulator path for a render: `/__ditto_sim/render/<kind>?<params>`.
 * A string, number or boolean is its own query key; an array or object is
 * JSON; undefined and null are left out. Render options (`theme`,
 * `brandAssets`, `illustrationLabel`) go in the same object.
 */
export function renderRoute(
  kind: string,
  params: Record<string, unknown> = {}
): string {
  if (!KIND.test(kind)) throw new TypeError(`invalid render kind "${kind}"`)
  const q = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    const encoded = encode(value)
    if (encoded !== undefined) q.append(key, encoded)
  }
  const query = q.toString()
  return `${RENDER_ROUTE_PREFIX}${kind}${query ? `?${query}` : ""}`
}

/** The kind and query of a render URL or path, or null for any other path. */
export function parseRenderRoute(
  input: string | URL
): { kind: string; query: URLSearchParams } | null {
  let url: URL
  try {
    url = new URL(input, "http://sim.invalid")
  } catch {
    return null
  }
  if (!url.pathname.startsWith(RENDER_ROUTE_PREFIX)) return null
  const kind = url.pathname.slice(RENDER_ROUTE_PREFIX.length).replace(/\/$/, "")
  if (!KIND.test(kind)) return null
  return { kind, query: url.searchParams }
}

/** Headers every render response carries: no caching, no network. */
export const RENDER_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'",
  "x-content-type-options": "nosniff",
}

interface RenderReply {
  status: number
  headers: Record<string, string>
  body: string
}

function reply(
  handler: RenderHandler,
  input: string | URL
): RenderReply | null {
  const route = parseRenderRoute(input)
  if (!route) return null
  const text = {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  }
  let html: string | undefined
  try {
    html = handler(route.kind, route.query)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      status: 400,
      headers: text,
      body: `render ${route.kind}: ${message}\n`,
    }
  }
  if (html === undefined) {
    return {
      status: 404,
      headers: text,
      body: `no render named "${route.kind}"\n`,
    }
  }
  return {
    status: 200,
    headers: { ...RENDER_HEADERS, "x-ditto-sim-render": route.kind },
    body: html,
  }
}

/**
 * A `Response` for a render request (for a fetch-style server: Next.js route
 * handlers, Hono, Bun.serve), or null when the URL is not a render route.
 */
export function renderResponse(
  handler: RenderHandler,
  request: Request | string | URL
): Response | null {
  const r = reply(
    handler,
    typeof request === "object" && "url" in request ? request.url : request
  )
  return r
    ? new Response(r.body, { status: r.status, headers: r.headers })
    : null
}

/** The parts of Node's request and response the middleware uses. */
export interface RenderNodeRequest {
  method?: string
  url?: string
}
export interface RenderNodeResponse {
  statusCode: number
  setHeader(name: string, value: string): unknown
  end(body?: string): unknown
}

/**
 * Connect-style middleware (Vite's dev and preview servers, Express) that
 * answers GET and HEAD on `/__ditto_sim/render/*` and passes everything else
 * on.
 */
export function renderMiddleware(handler: RenderHandler) {
  return (
    req: RenderNodeRequest,
    res: RenderNodeResponse,
    next: () => void
  ): void => {
    const method = req.method ?? "GET"
    const r =
      method === "GET" || method === "HEAD"
        ? reply(handler, req.url ?? "/")
        : null
    if (!r) return next()
    res.statusCode = r.status
    for (const [name, value] of Object.entries(r.headers))
      res.setHeader(name, value)
    res.end(method === "HEAD" ? undefined : r.body)
  }
}
