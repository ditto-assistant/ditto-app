/** Local endpoint fixtures for the real notification question component.
 * Only review-prefixed runs are intercepted; no request reaches a backend. */
import { RecipeRunSchema } from "@/api/recipes"
import {
  clearWhatsAppApprovalReview,
  whatsAppApprovalReviewResponse,
} from "./whatsAppApprovalReviewRequests"
import {
  clearTelegramApprovalReview,
  telegramApprovalReviewResponse,
} from "./telegramApprovalReviewRequests"
import {
  clearGroupMeApprovalReview,
  groupMeApprovalReviewResponse,
} from "./groupMeApprovalReviewRequests"
import {
  clearConnectedSendReview,
  connectedSendReviewResponse,
} from "./connectedSendReviewRequests"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { xRepostDemoResponse } from "./scenarios/xRepostDemo"
import { oaxacaTripResponse } from "./scenarios/oaxacaTrip"

export type ReviewQuestionMode = "fields" | "validation" | "pending" | "failure"
type ReviewResponse = {
  handled: true
  status: number
  body: unknown
  delayMs?: number
}
let current: { id: string; mode: ReviewQuestionMode } | undefined
const pending = new Set<() => void>()

export function clearFeedbackReviewRequests(): void {
  clearWhatsAppApprovalReview()
  clearGroupMeApprovalReview()
  clearTelegramApprovalReview()
  clearConnectedSendReview()
  current = undefined
  for (const finish of pending) finish()
  pending.clear()
}

export function setFeedbackReviewQuestion(
  id: string,
  mode: ReviewQuestionMode
): void {
  current = { id, mode }
}

function questionRun(id: string, mode: ReviewQuestionMode, completed = false) {
  const createdAt = new Date().toISOString()
  return RecipeRunSchema.parse({
    id,
    recipeId: "review-workflow",
    userId: SIMULATOR_USER_ID,
    status: completed ? "completed" : "awaiting_input",
    trigger: "manual",
    createdAt,
    stepRuns: completed
      ? []
      : [
          {
            id: `${id}-ask`,
            recipeRunId: id,
            position: 0,
            name: "Choose the next step",
            kind: "ask",
            status: "awaiting_input",
            createdAt,
            input: {
              prompt: "How should I prepare your project summary?",
              show: ["3 documents reviewed", "No changes have been sent."],
              questions: [
                {
                  name: "tone",
                  label: "Tone",
                  type: "string",
                  kind: "radio",
                  required: true,
                  default: "concise",
                  options: [
                    { value: "concise", label: "Concise" },
                    { value: "detailed", label: "Detailed" },
                  ],
                },
                {
                  name: "count",
                  label: "Number of highlights",
                  type: "number",
                  kind: "number",
                  required: true,
                  default: mode === "validation" ? 0 : 3,
                  min: 1,
                  max: 5,
                },
                {
                  name: "note",
                  label: "Anything to include?",
                  type: "string",
                  kind: "text",
                  default: "Key decisions and next steps",
                },
              ],
            },
          },
        ],
  })
}

export async function feedbackReviewResponse(
  path: string,
  method: string,
  body?: unknown
): Promise<ReviewResponse | undefined> {
  const whatsapp = await whatsAppApprovalReviewResponse(path, method)
  if (whatsapp) return whatsapp
  const telegram = await telegramApprovalReviewResponse(path, method, body)
  if (telegram) return telegram
  const groupMe = await groupMeApprovalReviewResponse(path, method)
  if (groupMe) return groupMe
  const send = await connectedSendReviewResponse(path, method, body)
  if (send) return send
  const xRepost = await xRepostDemoResponse(path, method, body)
  if (xRepost) return xRepost
  const oaxaca = await oaxacaTripResponse(path, method, body)
  if (oaxaca) return oaxaca
  const match = path.match(
    /\/recipe-runs\/(review-question-[^/?]+)(\/answer)?(?:\?|$)/
  )
  if (!match) return undefined
  const id = match[1]
  const mode = current?.id === id ? current.mode : "fields"
  if (method === "POST" && match[2]) {
    if (mode === "pending") {
      await new Promise<void>((resolve) => pending.add(resolve))
    } else if (mode === "failure") {
      return {
        handled: true,
        status: 503,
        body: {
          error: "Example unavailable service",
          code: "service_unavailable",
          ref: `REVIEW-WORKFLOW-${id}`,
        },
      }
    }
    return { handled: true, status: 200, body: questionRun(id, mode, true) }
  }
  return { handled: true, status: 200, body: questionRun(id, mode, !current) }
}
