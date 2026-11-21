import { describe, expect, it } from "vitest"
import { findSimulatorConversationPair } from "../mockChatState"
import { homeTurnRoutes } from "./homeTurns"
import { createRouter } from "./router"

const dispatch = createRouter(homeTurnRoutes)
const turn = (turnId: string, graphId = "") => ({
  turnId,
  question: "What needs me?",
  answer: "Two things.",
  card: { kind: "home_panels", data: { plan: { message: "Two things." } } },
  graphId,
})

describe("simulator Home turns (DITTO-3053)", () => {
  it("records a Home turn in Main once, with its card", () => {
    const first = dispatch("/api/v5/home/turns", "POST", turn("t-1"))
    expect(first?.status).toBe(200)
    const body = first?.body as { id: string; created: boolean }
    expect(body.created).toBe(true)
    const again = dispatch("/api/v5/home/turns", "POST", turn("t-1"))
    expect(again?.body).toEqual({
      id: body.id,
      threadId: "main",
      created: false,
    })
    const pair = findSimulatorConversationPair(body.id)
    expect(pair?.output?.map((part) => part.type)).toEqual([
      "text",
      "ditto_card",
    ])
  })

  it("refuses a Space and a malformed turn", () => {
    expect(
      dispatch("/api/v5/home/turns", "POST", turn("t-2", "app_1_u"))?.status
    ).toBe(409)
    expect(
      dispatch("/api/v5/home/turns", "POST", { turnId: "x" })?.status
    ).toBe(400)
  })
})
