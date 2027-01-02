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
    const key = chatQueueKey("", "agent-1")
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", row())
    )
    expect(isTurnStillFailed(queryClient, row(), "", "agent-1")).toBe(true)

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
    expect(isTurnStillFailed(queryClient, row(), "", "agent-1")).toBe(false)
  })

  it("treats an uncached queue as still failed", () => {
    expect(isTurnStillFailed(new QueryClient(), row(), "", "agent-1")).toBe(
      true
    )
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

  it("deduplicates concurrent retries for the same turn across card and notice", async () => {
    let resolveRpc!: (value: { event: ChatSocketEvent | null }) => void
    transport.retry.mockReturnValue(
      new Promise((resolve) => {
        resolveRpc = resolve
      })
    )
    const queryClient = new QueryClient()
    const key = chatQueueKey("", "agent-1")
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", row())
    )

    const first = retry(row(), queryClient)
    const second = retry(row(), queryClient)
    expect(transport.retry).toHaveBeenCalledTimes(1)
    expect(first.restartCommandMessage).toHaveBeenCalledTimes(1)
    expect(second.restartCommandMessage).not.toHaveBeenCalled()

    resolveRpc({ event: row({ status: "queued" }) })
    await Promise.all([first.done, second.done])
    expect(isTurnStillFailed(queryClient, row(), "", "agent-1")).toBe(false)
  })

  it("does not let a late queued ack regress a running turn or resurrect a completed one", async () => {
    let resolveRpc!: (value: { event: ChatSocketEvent | null }) => void
    transport.retry.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRpc = resolve
      })
    )
    const queryClient = new QueryClient()
    const key = chatQueueKey("", "agent-1")
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", row())
    )

    const first = retry(row(), queryClient)
    queryClient.setQueryData(key, (state: any) =>
      applyQueueMessageEvent(state, "agent-1", row({ status: "running" }))
    )
    resolveRpc({ event: row({ status: "queued" }) })
    await first.done
    expect(queryClient.getQueryData<any>(key)?.items[0]?.status).toBe("running")

    transport.retry.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRpc = resolve
      })
    )
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", row())
    )
    const second = retry(row(), queryClient)
    queryClient.setQueryData(key, (state: any) =>
      applyQueueMessageEvent(state, "agent-1", row({ status: "completed" }))
    )
    resolveRpc({ event: row({ status: "queued" }) })
    await second.done
    expect(queryClient.getQueryData<any>(key)?.items).toEqual([])
  })

  it("preserves failedAgainAfterRetry when a repeat retry RPC fails locally, without erasing server-accepted retries", async () => {
    const queryClient = new QueryClient()
    const key = chatQueueKey("", "agent-1")
    const firstFailure = row({ failedAt: "2026-12-25T10:00:00Z" })
    const secondFailure = row({ failedAt: "2026-12-25T10:01:00Z" })

    // First retry succeeds, then turn fails a second time at T2.
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", firstFailure)
    )
    transport.retry.mockResolvedValueOnce({
      event: row({ status: "queued" }),
    })
    await retry(firstFailure, queryClient).done
    queryClient.setQueryData(key, (state: any) =>
      applyQueueMessageEvent(state, "agent-1", secondFailure)
    )
    expect(failedAgainAfterRetry(secondFailure)).toBe(true)

    // Retry at T2 rejects locally before reaching the server: must keep repeat flag true.
    transport.retry.mockRejectedValueOnce(new Error("offline"))
    await expect(retry(secondFailure, queryClient).done).rejects.toThrow(
      "offline"
    )
    expect(failedAgainAfterRetry(secondFailure)).toBe(true)

    // Conversely, if a first retry at T1 reaches the server and WS reports T2 failure
    // before the T1 ack times out, T1 must stay recorded so T2 still reports repeat.
    resetRetriedTurnsForTest()
    let rejectRpc!: (err: Error) => void
    transport.retry.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRpc = reject
      })
    )
    queryClient.setQueryData(
      key,
      applyQueueMessageEvent(undefined, "agent-1", firstFailure)
    )
    const pending = retry(firstFailure, queryClient)
    queryClient.setQueryData(key, (state: any) =>
      applyQueueMessageEvent(state, "agent-1", secondFailure)
    )
    rejectRpc(new Error("ack timeout"))
    await expect(pending.done).rejects.toThrow("ack timeout")
    expect(failedAgainAfterRetry(secondFailure)).toBe(true)
  })
})
