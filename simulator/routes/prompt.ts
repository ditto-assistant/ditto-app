import { route } from "../lib/router"
import { streamCannedResponse } from "../lib/sse"
import type { Scenario } from "../scenarios/_schema"

function findCannedResponse(scenario: Scenario, inputText: string): string {
  const lower = inputText.toLowerCase()
  const triggers = scenario.cannedResponses?.triggers ?? []

  for (const trigger of triggers) {
    if (
      trigger.match.some((keyword) => lower.includes(keyword.toLowerCase()))
    ) {
      return trigger.response
    }
  }

  return (
    scenario.cannedResponses?.default ??
    "I'm a simulated version of Ditto running in demo mode. In the full app, I'd have access to your memories and knowledge graph to give you a personalized response. Sign up to experience the real thing!"
  )
}

export function registerPromptRoutes() {
  // V2 prompt (SSE streaming)
  route("POST", "/api/v2/prompt", async (req, _url, _params, scenario) => {
    const body = await req.json().catch(() => ({}))
    const inputText =
      body.message ?? body.messages?.at(-1)?.content ?? body.prompt ?? ""

    const responseText = findCannedResponse(scenario, inputText)
    return streamCannedResponse(responseText)
  })

  // Stop prompt
  route("POST", "/api/v2/users/:user_id/prompt/stop", () => {
    return Response.json({ stopped: true })
  })

  // Prompt status
  route("GET", "/api/v2/users/:user_id/prompt/status", () => {
    return Response.json({ streaming: false })
  })

  // Save response (v1 legacy)
  route("POST", "/v1/save-response", () => {
    return Response.json({ success: true })
  })

  // Create prompt (v1 legacy)
  route("POST", "/v1/create-prompt", () => {
    return Response.json({ success: true, pairId: `sim-pair-${Date.now()}` })
  })
}
