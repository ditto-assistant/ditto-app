import { route } from "../lib/router"
import { simulatorTOSAccepted } from "./misc"

export function registerUserRoutes() {
  route("GET", "/api/v2/users/:user_id", (_req, _url, _params, scenario) => {
    return Response.json(scenario.user)
  })

  route("GET", "/api/v4/users/:user_id", (_req, _url, _params, scenario) => {
    return Response.json(scenario.user)
  })

  route(
    "PATCH",
    "/api/v2/users/:user_id",
    async (req, _url, _params, scenario) => {
      const patch = await req.json().catch(() => ({}))
      scenario.user.preferences = {
        ...scenario.user.preferences,
        ...patch,
        preferredModels: patch.preferredModels
          ? {
              ...scenario.user.preferences.preferredModels,
              ...patch.preferredModels,
            }
          : scenario.user.preferences.preferredModels,
        memory: patch.memory
          ? { ...scenario.user.preferences.memory, ...patch.memory }
          : scenario.user.preferences.memory,
        tools: patch.tools
          ? { ...scenario.user.preferences.tools, ...patch.tools }
          : scenario.user.preferences.tools,
      }
      return Response.json(scenario.user)
    }
  )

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
    "/api/v4/username/:handle/available",
    (_req, _url, params, scenario) => {
      const requested = params.handle.toLowerCase()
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
        username: params.handle,
      })
    }
  )

  route(
    "PUT",
    "/api/v4/users/:user_id/username",
    async (req, _url, _params, scenario) => {
      const body = await req.json().catch(() => ({}))
      const handle = String(body.username ?? "").trim()
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(handle)) {
        return Response.json(
          { status: 400, message: "invalid handle" },
          { status: 400 }
        )
      }
      scenario.user.username = handle
      return Response.json({ username: handle })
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
      has_accepted: simulatorTOSAccepted,
      ever_accepted: simulatorTOSAccepted,
      tos_version: simulatorTOSAccepted ? "2.0" : undefined,
      accepted_at: simulatorTOSAccepted
        ? "2026-01-01T00:00:00.000Z"
        : undefined,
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
