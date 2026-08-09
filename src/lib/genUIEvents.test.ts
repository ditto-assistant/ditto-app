import { describe, expect, it } from "vitest"
import { onGenUIResponse, requestGenUIResponse } from "./genUIEvents"

const a2uiAction = {
  version: "v0.9" as const,
  action: {
    name: "respond" as const,
    surfaceId: "ui_board",
    sourceComponentId: "action-0",
    timestamp: "2026-08-09T18:30:00.000Z",
    context: {
      actionId: "approve",
      response: "Approve the board-call brief.",
    },
  },
}

describe("genUIEvents", () => {
  it("routes a generated action through the active composer seam", async () => {
    const stop = onGenUIResponse(async (request) => ({
      status: "queued",
      turnID: `${request.uiId}:${request.actionId}:${request.response}`,
    }))

    await expect(
      requestGenUIResponse({
        uiId: "ui_board",
        actionId: "approve",
        response: "Approve the board-call brief.",
        a2uiAction,
      })
    ).resolves.toEqual({
      status: "queued",
      turnID: "ui_board:approve:Approve the board-call brief.",
    })
    stop()
  })

  it("fails closed when no composer is mounted", async () => {
    await expect(
      requestGenUIResponse({
        uiId: "ui_board",
        actionId: "approve",
        response: "Approve it.",
        a2uiAction,
      })
    ).resolves.toMatchObject({ status: "unavailable" })
  })

  it("turns a rejected composer send into a failed receipt", async () => {
    const stop = onGenUIResponse(async () => {
      throw new Error("Queue unavailable")
    })

    await expect(
      requestGenUIResponse({
        uiId: "ui_board",
        actionId: "approve",
        response: "Approve it.",
        a2uiAction,
      })
    ).resolves.toEqual({
      status: "failed",
      reason: "Queue unavailable",
    })
    stop()
  })
})
