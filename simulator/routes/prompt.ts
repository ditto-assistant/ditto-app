import { route } from "../lib/router"
import { streamCannedResponse, type StreamEvent } from "../lib/sse"
import { getSimulatorArtifactForPresentation } from "./artifacts"
import type { Scenario } from "../scenarios/_schema"

const presentationArtifactId = "artifact-drive-rollout"
const presentationAgentId = "main"

function extractInputText(body: any): string {
  if (typeof body.message === "string") return body.message
  if (typeof body.prompt === "string") return body.prompt

  const lastMessage = body.messages?.at?.(-1)
  if (typeof lastMessage?.content === "string") return lastMessage.content

  if (Array.isArray(body.input)) {
    return body.input
      .map((part: any) =>
        typeof part?.content === "string" ? part.content : ""
      )
      .join("\n")
  }

  return ""
}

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

function buildArtifactPresentation(inputText: string): {
  responseText: string
  preludeEvents: StreamEvent[]
} | null {
  const lower = inputText.toLowerCase()
  if (
    !lower.includes("artifact") &&
    !lower.includes("present") &&
    !lower.includes("markdown") &&
    !lower.includes("document")
  ) {
    return null
  }

  const artifact = getSimulatorArtifactForPresentation(
    presentationAgentId,
    presentationArtifactId
  )
  if (!artifact) return null

  const toolCallID = "sim-tool-artifacts-present"
  const uri = `ditto://artifact/${presentationAgentId}/${presentationArtifactId}`
  const markdownLink = `[${artifact.title}](${uri})`
  const presentResult = {
    toolCallID,
    artifact,
    uri,
    markdownLink,
    presented: true,
    message: "Presented Drive access rollout memo",
  }

  return {
    responseText: `I opened ${markdownLink} in the artifacts panel. You can also jump to the related [Drive access memory](ditto://memory/pair-drive-rollout) or [Launch subject](ditto:///subject/subj-launch).`,
    preludeEvents: [
      {
        event: "tool.call.progress",
        data: {
          data: {
            id: toolCallID,
            name: "artifacts",
            arguments: JSON.stringify({
              operation: "present",
              artifact_id: presentationArtifactId,
            }),
          },
        },
      },
      {
        event: "tool.call.completed",
        data: { data: { id: toolCallID, name: "artifacts" } },
      },
      {
        event: "artifact.present",
        data: { data: presentResult },
      },
      {
        event: "tool.result",
        data: {
          data: {
            id: toolCallID,
            output: JSON.stringify(presentResult),
          },
        },
      },
    ],
  }
}

export function registerPromptRoutes() {
  // V2 prompt (SSE streaming)
  route("POST", "/api/v2/prompt", async (req, _url, _params, scenario) => {
    const body = await req.json().catch(() => ({}))
    const inputText = extractInputText(body)
    const artifactPresentation = buildArtifactPresentation(inputText)

    const responseText =
      artifactPresentation?.responseText ??
      findCannedResponse(scenario, inputText)
    return streamCannedResponse(responseText, {
      preludeEvents: artifactPresentation?.preludeEvents ?? [],
    })
  })

  // Stop prompt
  route("POST", "/api/v2/users/:user_id/prompt/stop", () => {
    return Response.json({ stopped: true })
  })

  // Prompt status
  route("GET", "/api/v2/users/:user_id/prompt/status", () => {
    return Response.json({ isStreaming: false })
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
