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
 * tools it used, and a chat without tools (or `wholeChat`) a draft written
 * from what was asked. Recipe create/get/list stay in mockRecipes.ts.
 *
 * Suggested workflows (`workflow-recommendations` scenario, §10.4): the list
 * of open ones, their answers (stateful), and a draft from each.
 */
import type { WorkflowRecommendationAnswer } from "@/api/workflowRecommendations"
import type { WorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import {
  answerSimulatorWorkflowSuggestion,
  digestWorkflowSynthesis,
  findSimulatorPair,
  simulatorWorkflowSuggestion,
  WORKFLOW_FROM_CHAT_SESSION_ID,
} from "../scenarios/workflowFromChat"
import { simulatorFlagOn } from "../simulatorFlags"
import {
  answerSimulatorRecommendation,
  draftSimulatorRecommendation,
  investorUpdateSynthesis,
  isDigestChat,
  isInvestorUpdateChat,
  openSimulatorRecommendations,
} from "../scenarios/workflowRecommendations"
import { failure, reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

// Suggested workflows switched off for the person: every route answers 404
// workflow_recommendations_unavailable, which the app hides silently.
let recommendationsOff = false
export function setSimulatorRecommendationsUnavailable(off: boolean) {
  recommendationsOff = off
}
const recommendationsUnavailable = () =>
  recommendationsOff || !simulatorFlagOn("workflow_recommendations")
    ? reply(
        {
          code: "workflow_recommendations_unavailable",
          error: "Suggested workflows are not available.",
          message: "Suggested workflows are not available.",
          status: 404,
        },
        404
      )
    : undefined

// A flag that is off answers 404 with its own code and changes nothing.
const flagOff = (flag: string, code: string, message: string) =>
  simulatorFlagOn(flag)
    ? undefined
    : reply({ code, error: message, message, status: 404 }, 404)

/** Test aid: the `entry` each draft request carried, oldest first. */
const draftEntries: string[] = []
export const simulatorDraftEntries = (): readonly string[] => draftEntries
/** Test aid: the pairs whose chip was reported seen, oldest first. */
const seenPairs: string[] = []
export const simulatorSeenSuggestions = (): readonly string[] => seenPairs
export function resetSimulatorChatToWorkflowLog() {
  draftEntries.length = 0
  seenPairs.length = 0
}

const RECOMMENDATION_ANSWERS: readonly WorkflowRecommendationAnswer[] = [
  "accepted",
  "dismissed",
  "muted",
]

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

/** The chat's first request, as the person put it. */
function firstPrompt(sessionId: string): string {
  const pair = simulatorConversationsBySession.get(sessionId)?.[0]
  const part = pair?.input?.find(
    (c): c is { type: "text"; content: string } =>
      typeof c === "object" && c !== null && "content" in c
  )
  return typeof part?.content === "string" ? part.content : ""
}

/**
 * A chat with nothing to replay (no tools, an imported chat): the backend
 * compiles a draft from what was asked and answered, as a description.
 */
function textSynthesis(sessionId: string, pairIds: string[]) {
  const session = simulatorSessions.find((s) => s.id === sessionId)
  const prompt = firstPrompt(sessionId)
  const draft = genericSynthesis(sessionId, pairIds[0] ?? "", [])
  return {
    ...draft,
    name: session?.title ?? "",
    description: prompt,
    steps: draft.steps.map((step) => ({
      ...step,
      name: session?.title || "Do it again",
      goal: prompt
        ? `Do this again with what's new since the last time: ${prompt}`
        : step.goal,
    })),
    source: {
      sessionId,
      pairIds: pairIds.length
        ? pairIds
        : (simulatorConversationsBySession.get(sessionId) ?? []).map(
            (p) => p.id
          ),
    },
  }
}

export const chatToWorkflowRoutes: SimulatorRoute[] = [
  route(
    "GET",
    `${USER}/workflow-recommendations`,
    () =>
      recommendationsUnavailable() ?? {
        recommendations: openSimulatorRecommendations(),
      }
  ),

  route(
    "POST",
    `${USER}/workflow-recommendations/:id/status`,
    ({ params, body }) => {
      const off = recommendationsUnavailable()
      if (off) return off
      const status = text(body.status) as WorkflowRecommendationAnswer
      if (!RECOMMENDATION_ANSWERS.includes(status))
        return failure(400, "status must be accepted, dismissed or muted")
      return (
        answerSimulatorRecommendation(params.id, status) ??
        failure(404, "No such workflow recommendation.")
      )
    }
  ),

  route(
    "POST",
    `${USER}/workflow-recommendations/:id/draft`,
    ({ params, body }) => {
      const off = recommendationsUnavailable()
      if (off) return off
      // `entry` is analytics only: "recommendation" unless it says "starter".
      draftEntries.push(text(body.entry) || "recommendation")
      return (
        draftSimulatorRecommendation(params.id) ??
        failure(404, "No such workflow recommendation.")
      )
    }
  ),

  route("POST", `${USER}/recipes/synthesize-from-thread`, ({ body }) => {
    const off = flagOff(
      "workflow_from_chat",
      "workflow_from_chat_unavailable",
      "Saving a chat as a workflow is not available."
    )
    if (off) return off
    if (text(body.entry)) draftEntries.push(text(body.entry))
    const sessionId = text(body.sessionId)
    if (!sessionId) return failure(400, "sessionId is required")
    const pairIds = Array.isArray(body.pairIds)
      ? body.pairIds.filter((id): id is string => typeof id === "string")
      : []
    const wholeChat = body.wholeChat === true
    const turns = simulatorConversationsBySession.get(sessionId) ?? []
    const anchor =
      text(body.anchorPairId) ||
      pairIds.at(-1) ||
      (wholeChat ? (turns.at(-1)?.id ?? "") : "")
    const found = anchor ? findSimulatorPair(anchor) : undefined
    const pairs = wholeChat
      ? turns.map((p) => p.id)
      : pairIds.length
        ? pairIds
        : [anchor]
    if (isDigestChat(sessionId))
      return digestWorkflowSynthesis(sessionId, pairs)
    if (isInvestorUpdateChat(sessionId))
      return investorUpdateSynthesis(sessionId, pairs)
    const repository = repositoryOf(found?.pair.output)
    // The scenario's turns (seeded or live, in any thread) draft the digest.
    if (repository || sessionId === WORKFLOW_FROM_CHAT_SESSION_ID)
      return digestWorkflowSynthesis(sessionId, pairs, repository)
    // An empty chat has nothing to draft from at all.
    if (!found && turns.length === 0)
      return failure(
        422,
        "There's nothing in this chat to turn into a workflow yet."
      )
    const tools = toolNames(found?.pair.output)
    // No tools to replay (or the whole chat asked for): draft from the text.
    if (wholeChat || tools.length === 0) return textSynthesis(sessionId, pairs)
    return genericSynthesis(sessionId, anchor, tools)
  }),

  route(
    "POST",
    `${USER}/chat-pairs/:pairId/workflow-suggestion`,
    ({ params, body }) => {
      const off = flagOff(
        "workflow_inline_suggestions",
        "workflow_inline_suggestions_unavailable",
        "Workflow suggestions are not available."
      )
      if (off) return off
      // `seen` is an acknowledgement: recorded once, never a status change.
      if (body.status === "seen") {
        const suggestion = simulatorWorkflowSuggestion(params.pairId)
        if (!suggestion)
          return failure(404, "This turn has no workflow suggestion.")
        if (!seenPairs.includes(params.pairId)) seenPairs.push(params.pairId)
        return { pairId: params.pairId, suggestion }
      }
      const status = text(body.status) as WorkflowSuggestionStatus
      if (!ANSWERS.includes(status))
        return failure(400, "status must be seen, accepted, dismissed or muted")
      return (
        answerSimulatorWorkflowSuggestion(params.pairId, status) ??
        failure(404, "This turn has no workflow suggestion.")
      )
    }
  ),
]
