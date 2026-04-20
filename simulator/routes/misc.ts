import { route } from "../lib/router"

const featureOnboardingStateByUser = new Map<string, Record<string, unknown>>()

export function registerMiscRoutes() {
  // Health check
  route("GET", "/api/v4/health", () => {
    return Response.json({ status: "ok", simulator: true })
  })

  // Build info
  route("GET", "/api/v4/info/build", () => {
    return Response.json({
      version: "simulator-0.1.0",
      environment: "simulator",
    })
  })

  // Region status
  route("GET", "/api/v4/region/status", () => {
    return Response.json({ blocked: false, region: "US" })
  })

  // Terms of service
  route("GET", "/api/v2/terms-of-service", () => {
    return Response.json({ version: "1.0", content: "Demo terms of service." })
  })

  route("POST", "/api/v2/terms-of-service/accept", () => {
    return new Response(null, { status: 204 })
  })

  // Drafts (v2 + v3)
  route("GET", "/api/v2/users/:user_id/drafts", () => {
    return Response.json({ draft: null })
  })

  route("GET", "/api/v3/users/:user_id/drafts", () => {
    return Response.json({ draft: null })
  })

  route("PATCH", "/api/v3/users/:user_id/drafts", () => {
    return new Response(null, { status: 204 })
  })

  // Personality sync
  route("GET", "/api/v3/users/:user_id/personality-sync-status", () => {
    return Response.json({ synced: true })
  })

  // What's new
  route("GET", "/api/v3/users/:user_id/app-preferences/whats-new", () => {
    return Response.json({ lastSeen: new Date().toISOString() })
  })

  route("POST", "/api/v3/users/:user_id/app-preferences/whats-new", () => {
    return new Response(null, { status: 204 })
  })

  route(
    "GET",
    "/api/v3/users/:user_id/app-preferences/feature-onboarding",
    (_req, _url, params) => {
      return Response.json({
        features: featureOnboardingStateByUser.get(params.user_id) ?? {},
      })
    }
  )

  route(
    "POST",
    "/api/v3/users/:user_id/app-preferences/feature-onboarding",
    async (req, _url, params) => {
      const body = (await req.json().catch(() => ({}))) as {
        features?: Record<string, unknown>
      }
      featureOnboardingStateByUser.set(params.user_id, body.features ?? {})
      return new Response(null, { status: 204 })
    }
  )

  // Bookmarks
  route("GET", "/api/v4/users/:user_id/bookmarks", () => {
    return Response.json({ items: [], nextCursor: "" })
  })

  // Collections
  route("GET", "/api/v4/users/:user_id/collections", () => {
    return Response.json({ items: [], nextCursor: "" })
  })

  // Goals
  route("GET", "/api/v4/users/:user_id/goals", () => {
    return Response.json({ items: [] })
  })

  route("GET", "/api/v4/users/:user_id/goals/active", () => {
    return Response.json({ items: [] })
  })

  // Thought trains
  route("GET", "/api/v4/users/:user_id/thought-trains", () => {
    return Response.json({ items: [] })
  })

  // Personality assessments
  route("GET", "/api/v4/users/:user_id/personality/assessments", () => {
    return Response.json({ assessments: [] })
  })

  // Friends
  route("GET", "/api/v4/users/:user_id/friends", () => {
    return Response.json({ items: [] })
  })

  route("GET", "/api/v4/users/:user_id/friends/requests", () => {
    return Response.json({ items: [] })
  })

  // Shares
  route("GET", "/api/v4/users/:user_id/shares", () => {
    return Response.json({ items: [] })
  })

  // MCP
  route("GET", "/api/v2/mcp/keys", () => {
    return Response.json({ keys: [] })
  })

  route("GET", "/api/v2/mcp/servers", () => {
    return Response.json({ servers: [] })
  })

  // Voices
  route("GET", "/api/v3/voices", () => {
    return Response.json({ voices: [] })
  })

  // Starter prompts
  route("POST", "/api/v4/users/:user_id/starter-prompts", () => {
    return Response.json({
      prompts: [
        "What have we talked about recently?",
        "Help me brainstorm ideas for my project",
        "Summarize what you know about me",
        "What are the connections between my interests?",
      ],
    })
  })

  // Feedback
  route("POST", "/v1/feedback", () => {
    return Response.json({ success: true })
  })

  // Balance (v1)
  route("GET", "/v1/balance", (_req, _url, _params, scenario) => {
    return Response.json({ balance: scenario.user?.balance ?? 100000 })
  })

  // Stripe (no-op in simulator)
  route("POST", "/v1/stripe/checkout-session", () => {
    return Response.json({ url: "#simulator-no-stripe" })
  })

  route("POST", "/v1/stripe/portal-session", () => {
    return Response.json({ url: "#simulator-no-stripe" })
  })

  // Upload (no-op)
  route("POST", "/api/v2/users/:user_id/upload/presigned", () => {
    return Response.json({ url: "https://example.com/fake-upload", fields: {} })
  })

  // Profile visibility
  route("GET", "/api/v4/users/:user_id/profile-visibility", () => {
    return Response.json({ visibility: "private" })
  })

  // Memory sharing
  route("GET", "/api/v4/users/:user_id/memory-sharing", () => {
    return Response.json({ items: [] })
  })

  // Google workspace
  route("GET", "/api/v4/users/:user_id/google/status", () => {
    return Response.json({ connected: false })
  })

  // Sync status
  route("POST", "/api/v3/users/:user_id/sync-status", () => {
    return Response.json({ status: "complete" })
  })

  route("POST", "/api/v4/users/:user_id/sync", () => {
    return Response.json({ messageId: "sim-sync-001", status: "complete" })
  })
}
