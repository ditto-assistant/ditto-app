import { route } from "../lib/router"

export function registerSessionRoutes() {
  route(
    "GET",
    "/api/v3/users/:user_id/sessions",
    (_req, _url, _params, scenario) => {
      return Response.json(scenario.sessions ?? { items: [], nextCursor: "" })
    }
  )

  route("POST", "/api/v3/users/:user_id/sessions", async (req) => {
    const body = await req.json().catch(() => ({}))
    return Response.json(
      {
        id: `sim-session-${Date.now()}`,
        title: body.title ?? "New Session",
        status: "active",
        metadata: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { status: 201 }
    )
  })

  route(
    "GET",
    "/api/v3/users/:user_id/sessions/:session_id",
    (_req, _url, params, scenario) => {
      const session = scenario.sessions?.items?.find(
        (s: any) => s.id === params.session_id
      )
      if (!session)
        return Response.json({ error: "not found" }, { status: 404 })
      return Response.json(session)
    }
  )

  route("PATCH", "/api/v3/users/:user_id/sessions/:session_id", () => {
    return new Response(null, { status: 204 })
  })

  route("DELETE", "/api/v3/users/:user_id/sessions/:session_id", () => {
    return new Response(null, { status: 204 })
  })
}
