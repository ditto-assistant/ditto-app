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
    "/api/v4/username/:username/available",
    (_req, _url, params, scenario) => {
      const requested = params.username.toLowerCase()
      const reserved = new Set([
        "admin",
        "api",
        "www",
        "support",
        "help",
        "ditto",
        "share",
        "settings",
        "login",
        "signup",
        "oauth",
        "mcp",
        "health",
        "status",
      ])
      const current = scenario.user.username?.toLowerCase() ?? ""
      return Response.json({
        available: !reserved.has(requested) && requested !== current,
        username: params.username,
      })
    }
  )

  route(
    "PUT",
    "/api/v4/users/:user_id/username",
    async (req, _url, _params, scenario) => {
      const body = await req.json().catch(() => ({}))
      const username = String(body.username ?? "").trim()
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        return Response.json(
          { status: 400, message: "invalid username" },
          { status: 400 }
        )
      }
      scenario.user.username = username
      return Response.json({ username })
    }
  )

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
