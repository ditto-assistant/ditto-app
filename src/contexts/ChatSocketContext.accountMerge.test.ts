import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import { ChatSocketEventSchema, userTopic } from "@/api/chatSocket"
import { ACCOUNT_MERGE_REQUESTS_KEY } from "@/hooks/useAccountMerge"
import { applyAccountMergeRealtimeEvent } from "./ChatSocketContext"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

const uid = "target-uid"

describe("applyAccountMergeRealtimeEvent", () => {
  it("ignores non-merge events and frames for other users", () => {
    const queryClient = new QueryClient()
    const spy = vi.spyOn(queryClient, "invalidateQueries")

    expect(
      applyAccountMergeRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "keepalive",
          topic: userTopic(uid),
        }),
        uid,
        queryClient
      )
    ).toBe(false)

    expect(
      applyAccountMergeRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "account_merge.updated",
          topic: userTopic("someone-else"),
          data: { requestId: "req-1", status: "pending", stage: "" },
        }),
        uid,
        queryClient
      )
    ).toBe(false)

    expect(spy).not.toHaveBeenCalled()
  })

  it("invalidates accountMergeRequests immediately on pending, requested, or stage='' updates", () => {
    const queryClient = new QueryClient()
    const spy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined)

    for (const data of [
      { requestId: "req-1", status: "pending", stage: "" },
      { requestId: "req-1", status: "pending", stage: "requested" },
      { requestId: "req-1", status: "running", stage: "" },
      { requestId: "req-1", status: "running", stage: "requested" },
      { requestId: "req-1", status: "failed", stage: "" },
    ]) {
      spy.mockClear()
      const handled = applyAccountMergeRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "account_merge.updated",
          topic: userTopic(uid),
          data,
        }),
        uid,
        queryClient
      )

      expect(handled).toBe(true)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
    }
  })

  it("invalidates all non-preview queries when data_moved or completed arrives", () => {
    const queryClient = new QueryClient()
    const spy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined)

    for (const data of [
      { requestId: "req-1", status: "running", stage: "data_moved" },
      { requestId: "req-1", status: "running", stage: "files_copied" },
      { requestId: "req-1", status: "running", stage: "deletion_requested" },
      { requestId: "req-1", status: "completed", stage: "deletion_requested" },
    ]) {
      spy.mockClear()
      const handled = applyAccountMergeRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "account_merge.updated",
          topic: userTopic(uid),
          data,
        }),
        uid,
        queryClient
      )
      expect(handled).toBe(true)
      expect(spy).toHaveBeenCalledTimes(1)
      const callArg = spy.mock.calls[0][0] as {
        predicate?: (q: { queryKey: unknown[] }) => boolean
      }
      expect(callArg.predicate).toBeTypeOf("function")
      expect(
        callArg.predicate?.({ queryKey: [ACCOUNT_MERGE_REQUESTS_KEY] })
      ).toBe(true)
      expect(
        callArg.predicate?.({ queryKey: ["accountMergePreview", "src"] })
      ).toBe(false)
    }
  })
})
