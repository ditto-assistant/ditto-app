import { afterEach, describe, expect, it } from "vitest"
import { swapPendingPairId } from "./conversationCacheUpdates"
import {
  messageRenderKey,
  rememberMessageRenderKey,
  resetMessageRenderKeys,
} from "./messageRenderKeys"

describe("messageRenderKeys", () => {
  afterEach(resetMessageRenderKeys)

  it("keeps a finished turn keyed by the id it was first drawn with", () => {
    const pages = {
      pages: [{ items: [{ id: "pending-1" }], nextCursor: "" }],
      pageParams: [""],
    } as unknown as Parameters<typeof swapPendingPairId>[0]
    const next = swapPendingPairId(pages, "pending-1", "pair-9")
    expect(next?.pages[0].items[0].id).toBe("pair-9")
    expect(messageRenderKey("pair-9")).toBe("pending-1")
    expect(messageRenderKey("unrelated")).toBe("unrelated")
  })

  it("follows a chain of renames back to the first id", () => {
    rememberMessageRenderKey("remote-2", "pending-1")
    rememberMessageRenderKey("pair-3", "remote-2")
    expect(messageRenderKey("pair-3")).toBe("pending-1")
  })
})
