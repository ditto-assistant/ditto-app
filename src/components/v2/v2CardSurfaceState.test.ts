import { afterEach, describe, expect, it } from "vitest"
import {
  addV2CardReceipt,
  consumeV2SearchCardRequest,
  requestV2SearchCard,
  selectV2Card,
  setV2CardAttentionCount,
  setV2CardSurfaceScope,
  showV2Cards,
  showV2Chat,
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardReceiptList,
  v2CardReturnTarget,
  v2CardSurfaceView,
  v2SearchCardRequest,
  v2SelectedCardID,
} from "./v2CardSurfaceState"

afterEach(() => {
  sessionStorage.clear()
  setV2CardSurfaceScope(`reset:${crypto.randomUUID()}`)
})

describe("v2CardSurfaceState", () => {
  it("switches the stable V2 stage between Chat and Cards", () => {
    setV2CardAttentionCount(3)
    showV2Cards()
    expect(v2CardSurfaceView()).toBe("cards")

    toggleV2CardSurface()
    expect(v2CardSurfaceView()).toBe("chat")

    showV2Chat()
    setV2CardAttentionCount(0)
  })

  it("keeps an intentionally opened Cards surface available", () => {
    setV2CardAttentionCount(1)
    showV2Cards()
    setV2CardAttentionCount(0)

    expect(v2CardAttentionCount()).toBe(0)
    expect(v2CardSurfaceView()).toBe("cards")
    showV2Chat()
  })

  it("requests a Search card while preserving the surface underneath", () => {
    const before = v2SearchCardRequest()

    requestV2SearchCard({ threadId: "regular-2", surface: "files" })

    expect(v2SearchCardRequest()).toBe(before + 1)
    expect(consumeV2SearchCardRequest(before + 1)).toBe(true)
    expect(consumeV2SearchCardRequest(before + 1)).toBe(false)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(v2CardReturnTarget()).toEqual({
      threadId: "regular-2",
      surface: "files",
    })
  })

  it("preserves the selected card and regular conversation return target", () => {
    setV2CardSurfaceScope("user-a::graph-main")
    showV2Cards({ threadId: "regular-7", surface: "chat" })
    selectV2Card("card-9")

    expect(v2SelectedCardID()).toBe("card-9")
    expect(showV2Chat()).toEqual({
      threadId: "regular-7",
      surface: "chat",
    })
    expect(v2CardReturnTarget()).toEqual({
      threadId: "regular-7",
      surface: "chat",
    })
  })

  it("persists Search as a notifications return surface", () => {
    setV2CardSurfaceScope("user-a::search")
    showV2Cards({ threadId: "slack-launch-week", surface: "search" })

    setV2CardSurfaceScope("user-b::other")
    setV2CardSurfaceScope("user-a::search")

    expect(v2CardReturnTarget()).toEqual({
      threadId: "slack-launch-week",
      surface: "search",
    })
    expect(v2CardSurfaceView()).toBe("cards")
  })

  // This state is module-global, so it outlives a thread, a graph, and a
  // login. Without a scope, one conversation's receipts show up in an
  // unrelated chat — and after a logout/login in the same SPA session, in a
  // different account's.
  it("drops receipts and attention when the owning scope changes", () => {
    setV2CardSurfaceScope("user-a::thread-1")
    addV2CardReceipt({ id: "r1", title: "Sent to Ditto", detail: "Approve" })
    setV2CardAttentionCount(2)
    showV2Cards()
    expect(v2CardReceiptList()).toHaveLength(1)

    setV2CardSurfaceScope("user-b::thread-1")

    expect(v2CardReceiptList()).toEqual([])
    expect(v2CardAttentionCount()).toBe(0)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("keeps receipts when the scope is re-set to the same value", () => {
    // Effects re-run on unrelated dependency changes; a repeat bind must not
    // wipe live receipts out from under the user.
    setV2CardSurfaceScope("user-a::thread-9")
    addV2CardReceipt({ id: "r2", title: "Sent to Ditto", detail: "Log it" })

    setV2CardSurfaceScope("user-a::thread-9")

    expect(v2CardReceiptList()).toHaveLength(1)
    setV2CardSurfaceScope("reset::")
  })
})
