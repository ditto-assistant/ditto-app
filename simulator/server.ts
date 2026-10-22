import { matchRoute } from "./lib/router"
import { registerUserRoutes } from "./routes/users"
import { registerMemoryRoutes } from "./routes/memories"
import { registerSessionRoutes } from "./routes/sessions"
import { registerConversationRoutes } from "./routes/conversations"
import { registerKGRoutes } from "./routes/kg"
import { registerModelRoutes } from "./routes/models"
import { registerSubscriptionRoutes } from "./routes/subscriptions"
import { registerPromptRoutes } from "./routes/prompt"
import { registerMiscRoutes } from "./routes/misc"
import { registerArtifactRoutes } from "./routes/artifacts"
import { registerSearchHistoryRoutes } from "./routes/searchHistory"
import type { Scenario } from "./scenarios/_schema"

// Register all routes
registerUserRoutes()
registerMemoryRoutes()
registerSessionRoutes()
registerConversationRoutes()
registerKGRoutes()
registerModelRoutes()
registerSubscriptionRoutes()
registerPromptRoutes()
registerMiscRoutes()
registerArtifactRoutes()
registerSearchHistoryRoutes()

// Load scenario
const scenarioName = process.env.SCENARIO ?? "college-student"
const scenarioPath = new URL(
  `./scenarios/${scenarioName}.json`,
  import.meta.url
)
let scenario: Scenario

try {
  const file = Bun.file(scenarioPath)
  scenario = await file.json()
  console.log(`Loaded scenario: ${scenario.meta.name} (${scenario.meta.id})`)
} catch (e) {
  console.error(`Failed to load scenario "${scenarioName}":`, e)
  process.exit(1)
}

// CORS headers
function addCorsHeaders(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set("Access-Control-Allow-Origin", "*")
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  )
  headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Device-ID, X-App-Version, X-Platform, X-Email"
  )
  headers.set("Access-Control-Max-Age", "86400")
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

const PORT = parseInt(process.env.PORT ?? "4100", 10)

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url)

    // CORS preflight
    if (req.method === "OPTIONS") {
      return addCorsHeaders(new Response(null, { status: 204 }))
    }

    // Match route
    const match = matchRoute(req.method, url.pathname)
    if (!match) {
      console.log(`[404] ${req.method} ${url.pathname}`)
      return addCorsHeaders(
        Response.json(
          { error: "Not found", path: url.pathname },
          { status: 404 }
        )
      )
    }

    try {
      const response = await match.handler(req, url, match.params, scenario)
      return addCorsHeaders(response)
    } catch (e) {
      console.error(`[500] ${req.method} ${url.pathname}:`, e)
      return addCorsHeaders(
        Response.json({ error: "Internal server error" }, { status: 500 })
      )
    }
  },
})

console.log(`Ditto Simulator running on http://localhost:${PORT}`)
console.log(`Scenario: ${scenario.meta.name}`)
