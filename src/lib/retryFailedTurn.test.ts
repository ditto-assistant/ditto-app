import type { User } from "firebase/auth"
import { QueryClient } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatSocketEvent, ChatSocketEventSchema } from "@/api/chatSocket"
import { applyQueueMessageEvent, chatQueueKey } from "@/lib/chatSocketBridge"

const transport = vi.hoisted(() => ({ retry: vi.fn() }))
vi.mock("@/lib/chatQueueTransport", () => ({
  retryChatQueueMessage: transport.retry,
}))

import {
  failedAgainAfterRetry,
  isTurnStillFailed,
  resetRetriedTurnsForTest,
  retryFailedTurn,
} from "./retryFailedTurn"

function row(overrides: Record<string, unknown> = {}): ChatSocketEvent {
  return ChatSocketEventSchema.parse({
    type: "message",
    id: "msg-1",
    messageID: "msg-1",
    agentID: "agent-1",
    status: "failed",
    content: "hello",
    failedAt: "2026-12-25T10:00:00Z",
    ...overrides,
  })
}

function retry(event: ChatSocketEvent, queryClient = new QueryClient()) {
  const restartCommandMessage = vi.fn()
  return {
    restartCommandMessage,
    done: retryFailedTurn({
      event,
      client: null,
      queryClient,
      conversation: { restartCommandMessage },
      topic: "thread:user\x00agent-1",
      user: { uid: "user" } as User,
      agentID: "agent-1",
      sessionID: "agent-1",
      graphID: "",
    }),
  }
}

describe("retryFailedTurn", () => {
  beforeEach(() => {
    resetRetriedTurnsForTest()
    transport.retry.mockReset()
  })

  it("resets the turn's row, retries it, and caches the queued row", async () => {
    const queryClient = new QueryClient()
    const key = chatQueueKey("user", "", "agent-1")
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", row())
    )
    const stillFailed = (uid: string) =>
      isTurnStillFailed(queryClient, row(), uid, "", "agent-1")
    expect(stillFailed("user")).toBe(true)

    transport.retry.mockResolvedValue({ event: row({ status: "queued" }) })
    const { restartCommandMessage, done } = retry(row(), queryClient)
    await done

    expect(restartCommandMessage).toHaveBeenCalledWith(
      [{ type: "text", content: "hello" }],
      "agent-1",
      "",
      "msg-1"
    )
    expect(transport.retry).toHaveBeenCalledWith(
      expect.objectContaining({ messageID: "msg-1", agentID: "agent-1" })
    )
    expect(stillFailed("user")).toBe(false)
    // Another account's queue is unknown, not this one's.
    expect(stillFailed("someone-else")).toBe(true)
  })

  it("treats an uncached queue as still failed", () => {
    expect(
      isTurnStillFailed(new QueryClient(), row(), "user", "", "agent-1")
    ).toBe(true)
  })

  it("reports a repeat only for a later failure of the same turn", async () => {
    transport.retry.mockResolvedValue({ event: null })
    const again = row({ failedAt: "2026-12-25T10:01:00Z" })
    expect(failedAgainAfterRetry(again)).toBe(false)
    await retry(row()).done
    expect(failedAgainAfterRetry(row())).toBe(false)
    expect(failedAgainAfterRetry(again)).toBe(true)
    expect(
      failedAgainAfterRetry({ ...again, id: "msg-2", messageID: "msg-2" })
    ).toBe(false)
  })
})
