import { describe, expect, it, vi } from "vitest"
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
        sessionId: "search-session-7",
      })
    ).resolves.toEqual({
      status: "queued",
      turnID: "ui_board:approve:Approve the board-call brief.",
    })
    stop()
  })

  it("delivers the stable card session to the composer", async () => {
    const handler = vi.fn(async () => ({
      status: "started" as const,
      turnID: "turn-search",
    }))
    const stop = onGenUIResponse(handler)

    await requestGenUIResponse({
      uiId: "ui_board",
      actionId: "approve",
      response: "Approve it.",
      a2uiAction,
      sessionId: "search-session-7",
    })

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "search-session-7" })
    )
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

  it("lets only the first mounted composer handle an action", async () => {
    const first = vi.fn(async () => ({
      status: "queued" as const,
      turnID: "turn_first",
    }))
    const second = vi.fn(async () => ({
      status: "queued" as const,
      turnID: "turn_second",
    }))
    const stopFirst = onGenUIResponse(first)
    const stopSecond = onGenUIResponse(second)

    await expect(
      requestGenUIResponse({
        uiId: "ui_board",
        actionId: "approve",
        response: "Approve it.",
        a2uiAction,
      })
    ).resolves.toEqual({ status: "queued", turnID: "turn_first" })
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
    stopFirst()
    stopSecond()
  })

  it("stops routing after a composer unregisters", async () => {
    const handler = vi.fn(async () => ({
      status: "queued" as const,
      turnID: "turn_removed",
    }))
    const stop = onGenUIResponse(handler)
    stop()

    await expect(
      requestGenUIResponse({
        uiId: "ui_board",
        actionId: "approve",
        response: "Approve it.",
        a2uiAction,
      })
    ).resolves.toMatchObject({ status: "unavailable" })
    expect(handler).not.toHaveBeenCalled()
  })

  it("does not leak non-Error rejection details into the UI", async () => {
    const stop = onGenUIResponse(async () => {
      throw { secret: "provider-key" }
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
      reason: "Ditto could not send that response.",
    })
    stop()
  })
})

describe("onGenUIResponse claiming", () => {
  const baseRequest = {
    uiId: "ui_search",
    actionId: "approve",
    response: "yes",
    a2uiAction: {} as never,
  }

  // The bug this fixes: a card rendered outside the chat composer had no
  // listener willing to take it, so the user got "The active composer is not
  // ready" instead of an answer.
  it("lets a declining listener pass the event to the next one", async () => {
    const taken: string[] = []
    const stopChat = onGenUIResponse(
      async () => {
        taken.push("chat")
        return { status: "started" }
      },
      (request) => request.uiId === "ui_chat"
    )
    const stopSearch = onGenUIResponse(
      async () => {
        taken.push("search")
        return { status: "started" }
      },
      (request) => request.uiId === "ui_search"
    )

    const receipt = await requestGenUIResponse(baseRequest)

    expect(taken).toEqual(["search"])
    expect(receipt.status).toBe("started")
    stopChat()
    stopSearch()
  })

  it("still reports unavailable when nobody claims the card", async () => {
    const stop = onGenUIResponse(
      async () => ({ status: "started" }),
      (request) => request.uiId === "ui_other"
    )

    const receipt = await requestGenUIResponse(baseRequest)

    expect(receipt.status).toBe("unavailable")
    stop()
  })

  // A listener with no predicate keeps the original take-everything behavior.
  it("treats an absent predicate as claiming everything", async () => {
    const taken: string[] = []
    const stop = onGenUIResponse(async () => {
      taken.push("any")
      return { status: "started" }
    })

    await requestGenUIResponse(baseRequest)

    expect(taken).toEqual(["any"])
    stop()
  })
})
