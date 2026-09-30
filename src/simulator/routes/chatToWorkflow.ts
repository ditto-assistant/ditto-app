/**
 * "Save what you did in chat as a workflow" (DITTO-121):
 *
 * - POST /chat-pairs/:pairId/workflow-suggestion records an answer to the
 *   end-of-turn offer and returns the status on record.
 *
 * The demo seeds no suggestions yet, so this only echoes the answer back in
 * the shape the chip renders from.
 */
import type { WorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { failure, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

const ANSWERS: readonly WorkflowSuggestionStatus[] = [
  "accepted",
  "dismissed",
  "muted",
]

const text = (value: unknown) => (typeof value === "string" ? value : "")

export const chatToWorkflowRoutes: SimulatorRoute[] = [
  route(
    "POST",
    `${USER}/chat-pairs/:pairId/workflow-suggestion`,
    ({ params, body }) => {
      const status = text(body.status) as WorkflowSuggestionStatus
      if (!ANSWERS.includes(status))
        return failure(400, "status must be accepted, dismissed or muted")
      return {
        pairId: params.pairId,
        suggestion: { version: 1, status, stepCount: 0 },
      }
    }
  ),
]
