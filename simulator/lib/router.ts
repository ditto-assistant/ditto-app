export type RouteParams = Record<string, string>

export type RouteHandler = (
  req: Request,
  url: URL,
  params: RouteParams,
  scenario: any
) => Response | Promise<Response>

interface Route {
  method: string
  pattern: string
  segments: string[]
  handler: RouteHandler
}

const routes: Route[] = []

export function route(method: string, pattern: string, handler: RouteHandler) {
  routes.push({
    method: method.toUpperCase(),
    pattern,
    segments: pattern.split("/").filter(Boolean),
    handler,
  })
}

export function matchRoute(
  method: string,
  pathname: string
): { handler: RouteHandler; params: RouteParams } | null {
  const pathSegments = pathname.split("/").filter(Boolean)

  for (const r of routes) {
    if (r.method !== method.toUpperCase()) continue
    if (r.segments.length !== pathSegments.length) continue

    const params: RouteParams = {}
    let matched = true

    for (let i = 0; i < r.segments.length; i++) {
      if (r.segments[i].startsWith(":")) {
        params[r.segments[i].slice(1)] = pathSegments[i]
      } else if (r.segments[i] !== pathSegments[i]) {
        matched = false
        break
      }
    }

    if (matched) {
      return { handler: r.handler, params }
    }
  }

  return null
}
