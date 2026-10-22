import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
vi.unmock("@/lib/toast")
import { toast } from "@/lib/toast"
import {
  resetV2NotificationsForTest,
  setV2NotificationScope,
  v2NotificationPeek,
  v2NotificationPeekQueue,
  v2Notifications,
} from "./v2Notifications"
import {
  addV2CardReceipt,
  selectV2Card,
  setV2CardAttentionCount,
  setV2CardReceiptScope,
  setV2CardSurfaceScope,
  showV2Cards,
  showV2Chat,
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardReturnTarget,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "./v2CardSurfaceState"

beforeEach(() => {
  resetV2NotificationsForTest()
  setV2NotificationScope("card-receipt-test")
  vi.useFakeTimers()
})

afterEach(() => {
  sessionStorage.clear()
  setV2CardSurfaceScope(`reset:${crypto.randomUUID()}`)
  resetV2NotificationsForTest()
  vi.restoreAllMocks()
  vi.useRealTimers()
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

  // This state is module-global, so it outlives a thread, a graph, and a
  // login. Without a scope, one conversation's receipts show up in an
  // unrelated chat — and after a logout/login in the same SPA session, in a
  // different account's.
  it("drops receipts and attention when the owning scope changes", () => {
    setV2CardSurfaceScope("user-a::thread-1")
    addV2CardReceipt({ id: "r1", title: "Sent to Ditto", detail: "Approve" })
    setV2CardAttentionCount(2)
    showV2Cards()
    expect(v2NotificationPeekQueue()).toHaveLength(1)

    setV2CardSurfaceScope("user-b::thread-1")

    expect(v2NotificationPeekQueue()).toEqual([])
    expect(v2CardAttentionCount()).toBe(0)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("keeps receipts when the scope is re-set to the same value", () => {
    // Effects re-run on unrelated dependency changes; a repeat bind must not
    // wipe live receipts out from under the user.
    setV2CardSurfaceScope("user-a::thread-9")
    addV2CardReceipt({ id: "r2", title: "Sent to Ditto", detail: "Log it" })

    setV2CardSurfaceScope("user-a::thread-9")

    expect(v2NotificationPeekQueue()).toHaveLength(1)
    setV2CardSurfaceScope("reset::")
  })

  it("shows a compact three-second receipt without a close control or history", () => {
    addV2CardReceipt({
      id: "saved",
      title: "Saved to chat",
      detail: "Reply ready",
    })
    expect(v2NotificationPeek()).toMatchObject({
      title: "Saved to chat · Reply ready",
      body: "",
      feedback: {
        status: "success",
        retention: "transient",
        duration: 3000,
        dismissible: false,
        actions: [],
      },
    })
    expect(v2Notifications()).toEqual([])
    vi.advanceTimersByTime(2999)
    expect(v2NotificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()).toBeUndefined()
  })

  it("replaces a repeated receipt and clears it on conversation changes", () => {
    setV2CardReceiptScope("alice:graph:chat-a")
    addV2CardReceipt({ id: "saved", title: "Saved", detail: "First" })
    addV2CardReceipt({ id: "saved", title: "Saved", detail: "Second" })
    expect(v2NotificationPeekQueue()).toHaveLength(1)
    expect(v2NotificationPeek()?.title).toBe("Saved · Second")
    setV2CardReceiptScope("alice:graph:chat-a")
    expect(v2NotificationPeek()).toBeDefined()
    setV2CardReceiptScope("alice:graph:chat-b")
    expect(v2NotificationPeek()).toBeUndefined()
  })

  it("preserves linked results as transient receipts with an Open action", () => {
    const publish = vi.spyOn(toast, "success")
    addV2CardReceipt({
      id: "linked",
      title: "Saved",
      detail: "Project brief",
      href: "/?view=files",
    })
    expect(v2NotificationPeek()).toMatchObject({
      title: "Saved",
      body: "Project brief",
      feedback: {
        duration: 8000,
        retention: "transient",
        actions: [{ id: "action", label: "Open" }],
      },
    })
    expect(publish.mock.calls[0][1]?.action?.onClick).toBeTypeOf("function")
    expect(v2Notifications()).toEqual([])
  })

  it("starts expiry when the receipt reaches the shared drawer", () => {
    toast.info("Earlier result", { duration: 5000 })
    addV2CardReceipt({ id: "queued", title: "Saved", detail: "Reply" })
    expect(v2NotificationPeek()?.title).toBe("Earlier result")
    vi.advanceTimersByTime(4999)
    expect(v2NotificationPeek()?.title).toBe("Earlier result")
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()?.title).toBe("Saved · Reply")
    vi.advanceTimersByTime(2999)
    expect(v2NotificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()).toBeUndefined()
  })
})
