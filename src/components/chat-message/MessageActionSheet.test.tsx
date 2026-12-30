import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { Capacitor } from "@capacitor/core"
import { App } from "@capacitor/app"
import * as platform from "@/lib/platform"
import { flush } from "solid-js"
import type { JSX } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const {
  beginMessageReply,
  focusMainInput,
  triggerHapticMock,
  trackMock,
  submitFlagMock,
} = vi.hoisted(() => ({
  beginMessageReply: vi.fn(),
  focusMainInput: vi.fn(),
  triggerHapticMock: vi.fn(),
  trackMock: vi.fn(),
  submitFlagMock: vi.fn(async () => true),
}))

vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn() } }))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: (...args: unknown[]) => triggerHapticMock(...args),
  triggerGestureHaptic: vi.fn(),
}))
vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => trackMock(...args),
}))
vi.mock("@/lib/engagement", () => ({
  engagement: {
    observeReading: vi.fn(),
    recordCopy: vi.fn(),
  },
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => true),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "viewer-1" }) }),
}))
vi.mock("@/hooks/useFontSize", () => ({
  useFontSize: () => ({ fontSize: () => "medium" }),
}))
vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({ confirmMemoryDeletion: vi.fn() }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  findKnowledgeGraphByAlias: () => undefined,
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isLoading: false,
    isPending: false,
  }),
  useResolvedAccessibleKnowledgeGraphAlias: () => ({
    data: undefined,
    isSuccess: false,
  }),
  useSelectedKgWritable: () => () => true,
}))
vi.mock("@/hooks/usePairFeedback", () => ({
  usePairFeedback: () => ({
    feedbackType: () => null,
    isSubmitting: () => false,
    submitFeedback: vi.fn(),
    addComment: vi.fn(),
    submitFlag: submitFlagMock,
    removeFeedback: vi.fn(),
    toggleFeedback: vi.fn(),
  }),
}))
vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: () => false,
    isLoading: () => false,
    isPlaying: () => false,
    currentPairId: () => null,
    currentTarget: () => null,
    play: vi.fn(),
    pause: vi.fn(),
  }),
}))
vi.mock("@/contexts/BookmarkContext", () => ({
  useBookmarkContext: () => ({
    isBookmarked: () => false,
    toggleBookmark: vi.fn(),
  }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    beginMessageEdit: vi.fn(),
    beginMessageReply,
    focusMainInput,
  }),
}))
vi.mock("./useResponseDocument", () => ({
  useResponseDocument: () => ({
    canSave: () => false,
    pending: () => false,
    saved: () => null,
    error: () => false,
    save: vi.fn(),
    open: vi.fn(),
  }),
}))
vi.mock("./MemoryShareDialog", () => ({
  default: () => null,
}))
vi.mock("./ForwardToAgentMenu", () => ({
  default: () => null,
}))
vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: JSX.Element }) => (
    <div class="markdown-content">{props.children}</div>
  ),
}))
vi.mock("./MessagePartsRenderer", () => ({
  isGenUIPart: () => false,
  default: (props: {
    parts?: Array<{ type: string; content: string }>
    footer?: JSX.Element
  }) => (
    <div data-testid="message-parts">
      <span data-testid="message-parts-text">
        {props.parts?.map((part) => part.content).join("\n")}
      </span>
      {props.footer}
    </div>
  ),
}))

import { getTopDrawerPortalRoot } from "@/lib/topDrawer"
import ChatMessage from "./ChatMessage"

function setPhone(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes("max-width: 767px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

function pointerDownTouch(target: Element) {
  const event = new MouseEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100,
  })
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "touch" },
    isPrimary: { value: true },
  })
  target.dispatchEvent(event)
}

async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve()
  await vi.advanceTimersByTimeAsync(0)
}

function buttonLabel(button: HTMLElement): string {
  const text = button.textContent?.trim()
  if (text) return text
  return button.getAttribute("aria-label")?.trim() ?? ""
}

describe("MessageActionSheet menu items with real MessageActions", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    beginMessageReply.mockClear()
    focusMainInput.mockClear()
    triggerHapticMock.mockClear()
    trackMock.mockClear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
    setPhone(false)
  })

  it("shows one Reply action alongside Copy, Select text, and More actions for a normal assistant message", async () => {
    setPhone(true)
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Hello from **Ditto**" }]}
        timestamp={new Date("2026-11-09T12:00:00Z")}
        isUser={false}
        canReplyToMessage
        menuProps={{ id: "pair-1" }}
      />
    ))

    pointerDownTouch(screen.getByTestId("message-parts-text"))
    vi.advanceTimersByTime(500)
    await settle()

    const sheet = screen.getByTestId("message-action-sheet")
    const labels = within(sheet).getAllByRole("button").map(buttonLabel)

    expect(labels).toEqual([
      "Reply",
      "Copy",
      "Select text",
      "Report response",
      "More actions",
    ])
    expect(new Set(labels).size).toBe(labels.length)
    expect(
      within(sheet).queryByRole("button", { name: "Reply to message" })
    ).toBeNull()
    expect(within(sheet).queryByTestId("message-reply-action")).toBeNull()

    // Opening More actions inside the sheet must mount into the sheet's own
    // top-drawer stacking context (after the sheet in DOM order) so the menu
    // paints above the sheet and stays accessible without hidden: true.
    const moreButton = within(sheet).getByRole("button", {
      name: "More actions",
    })
    fireEvent.pointerDown(moreButton, { button: 0, pointerType: "touch" })
    fireEvent.pointerUp(moreButton, { button: 0, pointerType: "touch" })
    fireEvent.click(moreButton)
    flush()
    await settle()

    expect(moreButton).toHaveAttribute("aria-expanded", "true")
    const menu = screen.getByRole("menu")
    const drawerRoot = getTopDrawerPortalRoot()
    expect(drawerRoot.contains(menu)).toBe(true)
    expect(
      Boolean(
        sheet.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(
      within(menu).getByRole("menuitem", {
        name: "Bookmark",
      })
    ).toBeInTheDocument()
    for (const removed of ["Helpful response", "Unhelpful response"]) {
      expect(within(menu).queryByRole("menuitem", { name: removed })).toBeNull()
    }
    // The sheet row is the report entry. More does not repeat it.
    expect(
      within(menu).queryByRole("menuitem", {
        name: "Report response",
      })
    ).toBeNull()
    expect(within(menu).queryByTestId("message-reply-menu-item")).toBeNull()
    expect(
      within(menu).queryByRole("menuitem", { name: /^Reply$/i })
    ).toBeNull()

    // Dismiss the nested dropdown and verify the single Reply row works.
    fireEvent.keyDown(menu, { key: "Escape" })
    flush()
    await settle()

    within(sheet).getByRole("button", { name: "Reply" }).click()
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
    expect(triggerHapticMock).toHaveBeenCalledWith("light")
    expect(trackMock).toHaveBeenCalledWith("conversation", {
      action: "reply",
      entry: "action_sheet",
    })
    expect(beginMessageReply).toHaveBeenCalledWith(
      expect.objectContaining({
        pairID: "pair-1",
        role: "assistant",
      })
    )
    expect(focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("blocks held Enter on sheet actions and Done but allows fresh presses", async () => {
    setPhone(true)
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Hello from Ditto" }]}
        timestamp={new Date("2026-11-09T12:00:00Z")}
        isUser={false}
        canReplyToMessage
        menuProps={{ id: "pair-1" }}
      />
    ))

    pointerDownTouch(screen.getByTestId("message-parts-text"))
    vi.advanceTimersByTime(500)
    await settle()

    const checkButton = (action: string) => {
      const button = screen.getByTestId(`message-action-sheet-${action}`)
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(button, held)).toBe(false)
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(button, { key: " " })).toBe(true)
      const composing = { ...held, isComposing: true }
      expect(fireEvent.keyDown(button, composing)).toBe(true)
    }
    for (const action of ["reply", "copy", "select", "report"])
      checkButton(action)

    fireEvent.click(screen.getByTestId("message-action-sheet-select"))
    flush()
    await settle()
    expect(screen.getByTestId("message-action-sheet-done")).toHaveFocus()
    checkButton("done")
  })

  it("omits Reply when the message cannot be replied to", async () => {
    setPhone(true)
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Hello from **Ditto**" }]}
        timestamp={new Date("2026-11-09T12:00:00Z")}
        isUser={false}
        canReplyToMessage={false}
        menuProps={{ id: "pair-1" }}
      />
    ))

    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()

    const sheet = screen.getByTestId("message-action-sheet")
    const labels = within(sheet).getAllByRole("button").map(buttonLabel)
    expect(labels).toEqual([
      "Copy",
      "Select text",
      "Report response",
      "More actions",
    ])
  })

  it("keeps Android reporting in the message action sheet only", async () => {
    setPhone(true)
    vi.spyOn(platform, "getPlatformInfo").mockReturnValue({
      ...platform.getPlatformInfo(),
      isAndroid: true,
    })
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "An answer" }]}
        timestamp={new Date()}
        isUser={false}
        menuProps={{ id: "pair-1" }}
        kgID="app_1_user"
      />
    ))
    expect(screen.queryByText("Report response")).toBeNull()
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()
    const sheet = screen.getByTestId("message-action-sheet")
    expect(
      within(sheet).getByRole("button", { name: "Report response" })
    ).toBeVisible()
  })

  it("uses one Android Back listener to dismiss the top layer and releases it", async () => {
    setPhone(true)
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android")
    const remove = vi.fn(async () => {})
    const listen = vi.spyOn(App, "addListener").mockResolvedValue({ remove })
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "An answer" }]}
        timestamp={new Date()}
        isUser={false}
        menuProps={{ id: "pair-1" }}
        kgID="app_1_user"
      />
    ))
    expect(listen).not.toHaveBeenCalled()
    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()
    screen.getByTestId("message-action-sheet-report").click()
    await settle()
    expect(listen).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole("dialog", { name: "Report response" })
    ).toBeInTheDocument()
    const back = listen.mock.calls[0][1] as () => void
    back()
    await settle()
    expect(screen.queryByRole("dialog", { name: "Report response" })).toBeNull()
    expect(screen.getByTestId("message-action-sheet")).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    back()
    await settle()
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it("opens Report response from the action sheet and submits the chosen reason", async () => {
    setPhone(true)
    submitFlagMock.mockClear()
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Hello from **Ditto**" }]}
        timestamp={new Date("2026-11-09T12:00:00Z")}
        isUser={false}
        menuProps={{ id: "pair-1" }}
        kgID="app_1_user"
      />
    ))

    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()

    const sheet = screen.getByTestId("message-action-sheet")
    within(sheet).getByTestId("message-action-sheet-report").click()
    await settle()

    const dialog = screen.getByRole("dialog", { name: "Report response" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Harmful" }))
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Submit report" })
    )
    await settle()
    expect(submitFlagMock).toHaveBeenCalledWith("harmful", "")
  })

  it("keeps one inline Reply button on desktop without duplicating it", () => {
    setPhone(false)
    render(() => (
      <ChatMessage
        outputParts={[{ type: "text", content: "Hello from **Ditto**" }]}
        timestamp={new Date("2026-11-09T12:00:00Z")}
        isUser={false}
        canReplyToMessage
        menuProps={{ id: "pair-1" }}
      />
    ))

    const labels = screen.getAllByRole("button").map(buttonLabel)
    expect(labels).toEqual(["Copy message", "Reply to message", "More actions"])
  })
})
