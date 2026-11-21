import type { ContentV2 } from "@/types/memory"
import { addSimulatorPartsConversation } from "../mockChatState"
import { failure, reply, route } from "./router"

const recorded = new Map<string, string>()

/**
 * POST /api/v5/home/turns (DITTO-3053): an answered Home turn lands in Main's
 * chat as a question and an answer carrying its cards. Idempotent on turnId,
 * personal Main only, like the backend.
 */
export const homeTurnRoutes = [
  route("POST", "/api/v5/home/turns", ({ body }) => {
    const { turnId, question, answer, card, graphId } = body as {
      turnId?: unknown
      question?: unknown
      answer?: unknown
      card?: { kind?: unknown; data?: unknown }
      graphId?: unknown
    }
    if (
      typeof turnId !== "string" ||
      !turnId ||
      typeof question !== "string" ||
      !question.trim() ||
      typeof answer !== "string" ||
      !answer.trim() ||
      card?.kind !== "home_panels" ||
      !card.data ||
      typeof card.data !== "object" ||
      Array.isArray(card.data)
    )
      return failure(400, "Invalid Home turn")
    if (graphId !== undefined && graphId !== null && String(graphId).trim())
      return failure(409, "Home turns are kept in personal Main only")
    const prior = recorded.get(turnId)
    if (prior) return reply({ id: prior, threadId: "main", created: false })
    const output: ContentV2[] = [
      { type: "text", content: answer },
      { type: "ditto_card", content: JSON.stringify(card) },
    ]
    const memory = addSimulatorPartsConversation(
      "main",
      [{ type: "text", content: question }],
      output
    )
    memory.messageOrigin = "home_dashboard"
    recorded.set(turnId, memory.id)
    return reply({ id: memory.id, threadId: "main", created: true })
  }),
]
