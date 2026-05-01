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
    return Response.json({
      has_accepted: true,
      tos_version: "1.0",
      accepted_at: "2026-01-01T00:00:00.000Z",
    })
  })

  route("GET", "/api/v4/users/:user_id/prompt-stats", () => {
    return Response.json({
      medianInputTokens: 900,
      medianOutputTokens: 450,
      source: "global",
    })
  })
}
