import { createRoot, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
vi.unmock("@/lib/toast")
import { toast } from "@/lib/toast"
import {
  notificationList,
  notificationPeek,
  notificationPeekQueue,
  resetNotificationsForTest,
  setNotificationScope,
} from "../notifications/notificationList"
import {
  addCardReceipt,
  cardAttentionCount,
  cardReturnTarget,
  cardSurfaceView,
  selectCard,
  selectedCardID,
  setCardAttentionCount,
  setCardReceiptScope,
  setCardSurfaceScope,
  showCards,
  showChat,
  toggleCardSurface,
  useCloseCardsOnNavigation,
} from "./cardSurfaceState"
import { navigationCommand } from "@/lib/surfaceNavigation"

beforeEach(() => {
  resetNotificationsForTest()
  flush()
  setNotificationScope("card-receipt-test")
  flush()
  vi.useFakeTimers()
})

afterEach(() => {
  window.history.replaceState(null, "", "/")
  sessionStorage.clear()
  setCardSurfaceScope(`reset:${crypto.randomUUID()}`)
  flush()
  resetNotificationsForTest()
  flush()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("cardSurfaceState", () => {
  it("switches the stable V2 stage between Chat and Cards", () => {
    setCardAttentionCount(3)
    flush()
    showCards()
    flush()
    expect(cardSurfaceView()).toBe("cards")

    toggleCardSurface()
    flush()
    expect(cardSurfaceView()).toBe("chat")

    showChat()
    flush()
    setCardAttentionCount(0)
    flush()
  })

  it("keeps an intentionally opened Cards surface available", () => {
    setCardAttentionCount(1)
    flush()
    showCards()
    flush()
    setCardAttentionCount(0)
    flush()

    expect(cardAttentionCount()).toBe(0)
    expect(cardSurfaceView()).toBe("cards")
    showChat()
    flush()
  })

  it("preserves the selected card and regular conversation return target", () => {
    setCardSurfaceScope("user-a::graph-main")
    flush()
    showCards({ threadId: "regular-7", surface: "chat" })
    flush()
    selectCard("card-9")
    flush()

    expect(selectedCardID()).toBe("card-9")
    expect(showChat()).toEqual({
      threadId: "regular-7",
      surface: "chat",
    })
    expect(cardReturnTarget()).toEqual({
      threadId: "regular-7",
      surface: "chat",
    })
  })

  it("persists the committed view, selection and return target together", async () => {
    setCardSurfaceScope("persist::graph-a")
    showCards({ threadId: "thread-a", surface: "friends" })
    selectCard("card-a")
    await Promise.resolve()

    expect(
      JSON.parse(
        sessionStorage.getItem("ditto:v2-card-surface:persist%3A%3Agraph-a") ??
          "{}"
      )
    ).toEqual({
      view: "cards",
      path: "/chat",
      selectedCardID: "card-a",
      returnTarget: { threadId: "thread-a", surface: "friends" },
    })
  })

  it("reopens the inbox on a reload of the page it covered", async () => {
    window.history.replaceState(null, "", "/files/all")
    setCardSurfaceScope("reload::graph-a")
    showCards({ threadId: null, surface: "files" })
    await Promise.resolve()
    setCardSurfaceScope("reload::other")
    flush()
    expect(cardSurfaceView()).toBe("chat")

    setCardSurfaceScope("reload::graph-a")
    flush()
    expect(cardSurfaceView()).toBe("cards")
  })

  it("shows the loaded page, not the inbox, when another URL is opened", async () => {
    window.history.replaceState(null, "", "/files/all")
    setCardSurfaceScope("cold::graph-a")
    showCards({ threadId: null, surface: "files" })
    await Promise.resolve()
    setCardSurfaceScope("cold::other")
    flush()

    window.history.replaceState(null, "", "/settings/apps")
    setCardSurfaceScope("cold::graph-a")
    flush()
    expect(cardSurfaceView()).toBe("chat")
  })

  it("does not reopen an inbox saved without the page it covered", () => {
    sessionStorage.setItem(
      "ditto:v2-card-surface:legacy%3A%3Agraph-a",
      JSON.stringify({ view: "cards", selectedCardID: "", returnTarget: null })
    )
    window.history.replaceState(null, "", "/settings/apps")
    setCardSurfaceScope("legacy::graph-a")
    flush()
    expect(cardSurfaceView()).toBe("chat")
  })

  it("closes the inbox on any explicit navigation command", () => {
    const dispose = createRoot((dispose) => {
      useCloseCardsOnNavigation()
      return dispose
    })
    flush()
    showCards({ threadId: "thread-a", surface: "files" })
    flush()
    expect(cardSurfaceView()).toBe("cards")

    // A context-panel link such as Library > All files.
    navigationCommand(() => {})()
    flush()
    expect(cardSurfaceView()).toBe("chat")

    // Reopening afterwards still works and stays open until the next command.
    showCards()
    flush()
    expect(cardSurfaceView()).toBe("cards")
    dispose()
  })

  it("does not persist a pending write into another scope", async () => {
    setCardSurfaceScope("pending::graph-a")
    showCards({ threadId: "thread-a", surface: "chat" })
    selectCard("card-a")
    setCardSurfaceScope("pending::graph-b")
    await Promise.resolve()

    expect(
      sessionStorage.getItem("ditto:v2-card-surface:pending%3A%3Agraph-a")
    ).toBeNull()
    expect(
      sessionStorage.getItem("ditto:v2-card-surface:pending%3A%3Agraph-b")
    ).toBeNull()
    expect(selectedCardID()).toBe("")
    expect(cardSurfaceView()).toBe("chat")
  })

  // This state is module-global, so it outlives a thread, a graph, and a
  // login. Without a scope, one conversation's receipts show up in an
  // unrelated chat — and after a logout/login in the same SPA session, in a
  // different account's.
  it("drops receipts and attention when the owning scope changes", () => {
    setCardSurfaceScope("user-a::thread-1")
    flush()
    addCardReceipt({ id: "r1", title: "Sent to Ditto", detail: "Approve" })
    setCardAttentionCount(2)
    flush()
    showCards()
    flush()
    expect(notificationPeekQueue()).toHaveLength(1)

    setCardSurfaceScope("user-b::thread-1")
    flush()

    expect(notificationPeekQueue()).toEqual([])
    expect(cardAttentionCount()).toBe(0)
    expect(cardSurfaceView()).toBe("chat")
  })

  it("keeps receipts when the scope is re-set to the same value", () => {
    // Effects re-run on unrelated dependency changes; a repeat bind must not
    // wipe live receipts out from under the user.
    setCardSurfaceScope("user-a::thread-9")
    flush()
    addCardReceipt({ id: "r2", title: "Sent to Ditto", detail: "Log it" })

    setCardSurfaceScope("user-a::thread-9")
    flush()

    expect(notificationPeekQueue()).toHaveLength(1)
    setCardSurfaceScope("reset::")
    flush()
  })

  it("shows a compact three-second receipt without a close control or history", () => {
    addCardReceipt({
      id: "saved",
      title: "Saved to chat",
      detail: "Reply ready",
    })
    flush()
    expect(notificationPeek()).toMatchObject({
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
    expect(notificationList()).toEqual([])
    vi.advanceTimersByTime(2999)
    flush()
    expect(notificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    flush()
    expect(notificationPeek()).toBeUndefined()
  })

  it("replaces a repeated receipt and clears it on conversation changes", () => {
    setCardReceiptScope("alice:graph:chat-a")
    flush()
    addCardReceipt({ id: "saved", title: "Saved", detail: "First" })
    addCardReceipt({ id: "saved", title: "Saved", detail: "Second" })
    flush()
    expect(notificationPeekQueue()).toHaveLength(1)
    expect(notificationPeek()?.title).toBe("Saved · Second")
    setCardReceiptScope("alice:graph:chat-a")
    flush()
    expect(notificationPeek()).toBeDefined()
    setCardReceiptScope("alice:graph:chat-b")
    flush()
    expect(notificationPeek()).toBeUndefined()
  })

  it("preserves linked results as transient receipts with an Open action", () => {
    const publish = vi.spyOn(toast, "success")
    addCardReceipt({
      id: "linked",
      title: "Saved",
      detail: "Project brief",
      href: "/?view=files",
    })
    flush()
    expect(notificationPeek()).toMatchObject({
      title: "Saved",
      body: "Project brief",
      feedback: {
        duration: 8000,
        retention: "transient",
        actions: [{ id: "action", label: "Open" }],
      },
    })
    expect(publish.mock.calls[0][1]?.action?.onClick).toBeTypeOf("function")
    expect(notificationList()).toEqual([])
  })

  it("starts expiry when the receipt reaches the shared drawer", () => {
    toast.info("Earlier result", { duration: 5000 })
    addCardReceipt({ id: "queued", title: "Saved", detail: "Reply" })
    flush()
    expect(notificationPeek()?.title).toBe("Earlier result")
    vi.advanceTimersByTime(4999)
    flush()
    expect(notificationPeek()?.title).toBe("Earlier result")
    vi.advanceTimersByTime(1)
    flush()
    expect(notificationPeek()?.title).toBe("Saved · Reply")
    vi.advanceTimersByTime(2999)
    flush()
    expect(notificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    flush()
    expect(notificationPeek()).toBeUndefined()
  })
})
