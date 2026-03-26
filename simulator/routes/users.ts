import { route } from "../lib/router"

export function registerUserRoutes() {
  route("GET", "/api/v2/users/:user_id", (_req, _url, _params, scenario) => {
    return Response.json(scenario.user)
  })

  route("GET", "/api/v4/users/:user_id", (_req, _url, _params, scenario) => {
    return Response.json(scenario.user)
  })

  route("PATCH", "/api/v2/users/:user_id", () => {
    return new Response(null, { status: 204 })
  })

  route("PATCH", "/api/v4/users/:user_id", () => {
    return new Response(null, { status: 204 })
  })

  route("PATCH", "/api/v2/users/:user_id/name", () => {
    return new Response(null, { status: 204 })
  })

  route("PATCH", "/api/v4/users/:user_id/name", () => {
    return new Response(null, { status: 204 })
  })

  route(
    "GET",
    "/api/v2/users/:user_id/conversation-count",
    (_req, _url, _params, scenario) => {
      return Response.json({ count: scenario.conversations?.length ?? 0 })
    }
  )

  route(
    "GET",
    "/api/v4/users/:user_id/conversation-count",
    (_req, _url, _params, scenario) => {
      return Response.json({ count: scenario.conversations?.length ?? 0 })
    }
  )

  route("POST", "/api/v2/users", (_req, _url, _params, scenario) => {
    return Response.json(scenario.user, { status: 201 })
  })

  route("GET", "/api/v2/users/:user_id/tos-status", () => {
    return Response.json({ accepted: true, version: "1.0" })
  })

  route("GET", "/api/v4/users/:user_id/prompt-stats", () => {
    return Response.json({ totalTokens: 125000, totalPrompts: 342 })
  })
}
