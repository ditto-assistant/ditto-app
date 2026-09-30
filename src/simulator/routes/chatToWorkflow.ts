/**
 * "Save what you did in chat as a workflow" (DITTO-121):
 *
 * - POST /recipes/synthesize-from-thread compiles a chat turn into a draft
 *   (same shape as /recipes/synthesize, plus `source` and `toolsNotInTrace`);
 * - POST /chat-pairs/:pairId/workflow-suggestion records an answer to the
 *   end-of-turn offer and returns the status on record.
 *
 * The `workflow-from-chat` scenario's turn gets a realistic 3-step draft with
 * two inputs; any other turn with tool calls gets a plain draft built from the
 * tools it used. Recipe create/get/list stay in mockRecipes.ts.
 */
import type { WorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import {
  answerSimulatorWorkflowSuggestion,
  digestWorkflowSynthesis,
  findSimulatorPair,
  WORKFLOW_FROM_CHAT_SESSION_ID,
} from "../scenarios/workflowFromChat"
import { failure, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

const ANSWERS: readonly WorkflowSuggestionStatus[] = [
  "accepted",
  "dismissed",
  "muted",
]

const text = (value: unknown) => (typeof value === "string" ? value : "")

function toolNames(output: unknown): string[] {
  if (!Array.isArray(output)) return []
  const names: string[] = []
  for (const part of output as Array<{ toolCall?: { name?: string } }>) {
    const name = part?.toolCall?.name
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

/** owner/name from the turn's own list_pull_requests call, if it made one. */
function repositoryOf(output: unknown): string | undefined {
  if (!Array.isArray(output)) return undefined
  for (const part of output as Array<{
    toolCall?: { name?: string; args?: string }
  }>) {
    if (part?.toolCall?.name !== "github__list_pull_requests") continue
    try {
      const args = JSON.parse(part.toolCall.args ?? "{}") as {
        owner?: string
        repo?: string
      }
      if (args.owner && args.repo) return `${args.owner}/${args.repo}`
    } catch {
      return undefined
    }
  }
  return undefined
}

function genericSynthesis(sessionId: string, pairId: string, tools: string[]) {
  return {
    name: "",
    description: "",
    steps: [
      {
        name: "Do the task again",
        key: "result",
        kind: "agentic",
        goal: "Repeat what was done in this chat and report what you found.",
        script: "",
        outputKey: "result",
        control: null,
        allowedTools: tools,
        autoApproveTools: [],
        onError: "stop",
        inputMapping: null,
        condition: null,
      },
    ],
    edges: [],
    inputSchema: [],
    issues: null,
    model: "gpt-5.4-mini",
    attempts: 1,
    ok: true,
    source: { sessionId, pairIds: [pairId] },
    toolsNotInTrace: [],
  }
}

export const chatToWorkflowRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/recipes/synthesize-from-thread`, ({ body }) => {
    const sessionId = text(body.sessionId)
    if (!sessionId) return failure(400, "sessionId is required")
    const pairIds = Array.isArray(body.pairIds)
      ? body.pairIds.filter((id): id is string => typeof id === "string")
      : []
    const anchor = text(body.anchorPairId) || pairIds.at(-1) || ""
    const found = anchor ? findSimulatorPair(anchor) : undefined
    const pairs = pairIds.length ? pairIds : [anchor]
    const repository = repositoryOf(found?.pair.output)
    // The scenario's turns (seeded or live, in any thread) draft the digest.
    if (repository || sessionId === WORKFLOW_FROM_CHAT_SESSION_ID)
      return digestWorkflowSynthesis(sessionId, pairs, repository)
    const tools = toolNames(found?.pair.output)
    if (!found || tools.length === 0)
      return failure(
        422,
        "There's nothing in this chat to turn into a workflow yet."
      )
    return genericSynthesis(sessionId, anchor, tools)
  }),

  route(
    "POST",
    `${USER}/chat-pairs/:pairId/workflow-suggestion`,
    ({ params, body }) => {
      const status = text(body.status) as WorkflowSuggestionStatus
      if (!ANSWERS.includes(status))
        return failure(400, "status must be accepted, dismissed or muted")
      return (
        answerSimulatorWorkflowSuggestion(params.pairId, status) ??
        failure(404, "This turn has no workflow suggestion.")
      )
    }
  ),
]
