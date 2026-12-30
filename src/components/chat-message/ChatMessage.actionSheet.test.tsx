import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"

const gestureHaptic = vi.fn()
const triggerHapticMock = vi.fn()
const trackMock = vi.fn()
const beginMessageReply = vi.fn()
const focusMainInput = vi.fn()

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: (...args: unknown[]) => triggerHapticMock(...args),
  triggerGestureHaptic: (...args: unknown[]) => gestureHaptic(...args),
}))
vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => trackMock(...args),
}))
vi.mock("@/hooks/useFontSize", () => ({
  useFontSize: () => ({ fontSize: () => "medium" }),
}))
vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({ confirmMemoryDeletion: vi.fn() }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    beginMessageEdit: vi.fn(),
    beginMessageReply,
    focusMainInput,
  }),
}))
vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: JSX.Element }) => (
    <div class="markdown-content">{props.children}</div>
  ),
}))
vi.mock("./MessageActions", () => ({
  default: (props: { canCopy?: boolean; canReply?: boolean }) => (
    <div
      data-testid="message-actions"
      data-can-copy={String(props.canCopy !== false)}
      data-can-reply={String(props.canReply === true)}
    />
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
      <a href="https://example.com" data-testid="reply-link">
        link
      </a>
      {props.footer}
    </div>
  ),
}))

import ChatMessage from "./ChatMessage"
import MessageActionSheet from "./MessageActionSheet"

/** Pretend to be a phone (or not) for useMediaQuery. */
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

/** jsdom has no PointerEvent; a MouseEvent with the pointer fields will do. */
function pointer(
  target: Element,
  type: string,
  init: {
    x?: number
    y?: number
    pointerType?: string
    pointerId?: number
    isPrimary?: boolean
  } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x ?? 100,
    clientY: init.y ?? 100,
  })
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? "touch" },
    isPrimary: { value: init.isPrimary ?? true },
  })
  target.dispatchEvent(event)
}

/** Lets Solid's batched writes and Kobalte's presence settle. */
async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve()
  await vi.advanceTimersByTimeAsync(0)
}

function renderReply(options?: { canReplyToMessage?: boolean }) {
  return render(() => (
    <ChatMessage
      outputParts={[{ type: "text", content: "Hello from **Ditto**" }]}
      timestamp={new Date("2026-11-09T12:00:00Z")}
      isUser={false}
      canReplyToMessage={options?.canReplyToMessage}
      menuProps={{ id: "sheet-1" }}
    />
  ))
}

describe("ChatMessage phone action sheet (DITTO-2635)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    gestureHaptic.mockClear()
    triggerHapticMock.mockClear()
    trackMock.mockClear()
    beginMessageReply.mockClear()
    focusMainInput.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    setPhone(false)
  })

  it("keeps the inline action row on desktop", async () => {
    setPhone(false)
    const { container } = renderReply({ canReplyToMessage: true })
    const row = container.querySelector(".chat-message-row")!
    expect(row).toHaveClass("is-assistant-bubble")
    expect(row).not.toHaveClass("has-action-sheet")
    const actions = screen.getByTestId("message-actions")
    expect(actions).toBeInTheDocument()
    expect(actions).toHaveAttribute("data-can-copy", "true")
    expect(actions).toHaveAttribute("data-can-reply", "true")
    expect(screen.queryByTestId("message-action-sheet-trigger")).toBeNull()
  })

  it("holds only content on a phone, with an accessible way to the actions", async () => {
    setPhone(true)
    const { container } = renderReply({ canReplyToMessage: true })
    expect(container.querySelector(".chat-message-row")).toHaveClass(
      "has-action-sheet"
    )
    expect(screen.queryByTestId("message-actions")).toBeNull()
    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()
    const sheet = screen.getByTestId("message-action-sheet")
    expect(sheet).toHaveAttribute("role", "dialog")
    expect(screen.getByTestId("message-action-sheet-reply")).toBeInTheDocument()
    expect(screen.getByTestId("message-action-sheet-copy")).toBeInTheDocument()
    expect(
      screen.getByTestId("message-action-sheet-select")
    ).toBeInTheDocument()
    // The reply's own row moves into the sheet, minus Copy and Reply (the sheet owns both).
    const actions = screen.getByTestId("message-actions")
    expect(sheet).toContainElement(actions)
    expect(actions).toHaveAttribute("data-can-copy", "false")
    expect(actions).toHaveAttribute("data-can-reply", "false")

    screen.getByTestId("message-action-sheet-reply").click()
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    expect(triggerHapticMock).toHaveBeenCalledWith("light")
    expect(trackMock).toHaveBeenCalledWith("conversation", {
      action: "reply",
      entry: "action_sheet",
    })
    expect(beginMessageReply).toHaveBeenCalledTimes(1)
    expect(focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("returns to the keyboard trigger after Done without reopening on repeat", async () => {
    setPhone(true)
    renderReply()
    const trigger = screen.getByTestId("message-action-sheet-trigger")
    trigger.focus()
    trigger.click()
    await settle()
    screen.getByTestId("message-action-sheet-select").click()
    await settle()
    const done = screen.getByTestId("message-action-sheet-done")
    done.focus()
    done.click()
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    expect(trigger).toHaveFocus()
    const enter = (repeat: boolean, isComposing = false) =>
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          repeat,
          isComposing,
        })
      )
    expect(enter(true)).toBe(false)
    expect(enter(false)).toBe(true)
    expect(enter(true, true)).toBe(true)
  })

  it("leaves focus on the reply composer when the sheet closes", async () => {
    setPhone(true)
    const { container } = renderReply({ canReplyToMessage: true })
    const composer = document.createElement("textarea")
    container.append(composer)
    focusMainInput.mockImplementationOnce(() => composer.focus())
    const trigger = screen.getByTestId("message-action-sheet-trigger")
    trigger.focus()
    trigger.click()
    await settle()
    screen.getByTestId("message-action-sheet-reply").click()
    await settle()
    await vi.advanceTimersByTimeAsync(50)
    expect(composer).toHaveFocus()
  })

  it("opens on a held touch, with a haptic, and swallows the lift's click", async () => {
    setPhone(true)
    renderReply()
    const text = screen.getByTestId("message-parts-text")
    pointer(text, "pointerdown")
    vi.advanceTimersByTime(499)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
    vi.advanceTimersByTime(1)
    await settle()
    expect(screen.getByTestId("message-action-sheet")).toBeInTheDocument()
    expect(gestureHaptic).toHaveBeenCalledWith("menu-open")
  })

  it("swallows only the lift's click, and never a later one", async () => {
    setPhone(true)
    renderReply()
    const text = screen.getByTestId("message-parts-text")
    const link = screen.getByTestId("reply-link")
    const click = () => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true })
      link.dispatchEvent(event)
      return event.defaultPrevented
    }
    pointer(text, "pointerdown")
    vi.advanceTimersByTime(500)
    await settle()
    expect(click()).toBe(true)
    expect(click()).toBe(false)

    // A lift that clicks elsewhere must not leave the flag set.
    pointer(text, "pointerdown")
    vi.advanceTimersByTime(500)
    await settle()
    vi.advanceTimersByTime(1_000)
    expect(click()).toBe(false)
  })

  it("keeps the native context menu on links", () => {
    setPhone(true)
    renderReply()
    const menu = (target: Element) => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(menu(screen.getByTestId("reply-link"))).toBe(false)
    expect(menu(screen.getByTestId("message-parts-text"))).toBe(true)
  })

  it("offers no text actions for a reply without text", async () => {
    render(() => (
      <MessageActionSheet
        open
        onOpenChange={() => {}}
        onCopy={async () => false}
        text="   "
      >
        <button type="button">More actions</button>
      </MessageActionSheet>
    ))
    await settle()
    expect(screen.queryByTestId("message-action-sheet-copy")).toBeNull()
    expect(screen.queryByTestId("message-action-sheet-select")).toBeNull()
    expect(screen.getByText("More actions")).toBeInTheDocument()
  })

  it("does not open when the finger moves (a scroll) or lifts early", async () => {
    setPhone(true)
    renderReply()
    const text = screen.getByTestId("message-parts-text")
    pointer(text, "pointerdown")
    pointer(text, "pointermove", { y: 112 })
    vi.advanceTimersByTime(800)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()

    pointer(text, "pointerdown")
    vi.advanceTimersByTime(200)
    pointer(text, "pointerup")
    vi.advanceTimersByTime(800)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()

    pointer(text, "pointerdown")
    pointer(text, "pointercancel")
    vi.advanceTimersByTime(800)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
  })

  it("a second finger neither cancels nor restarts the hold", async () => {
    setPhone(true)
    renderReply()
    const text = screen.getByTestId("message-parts-text")
    pointer(text, "pointerdown")
    vi.advanceTimersByTime(250)
    pointer(text, "pointerdown", { pointerId: 2, isPrimary: false })
    pointer(text, "pointerup", { pointerId: 2, isPrimary: false })
    vi.advanceTimersByTime(250)
    await settle()
    expect(screen.getByTestId("message-action-sheet")).toBeInTheDocument()
  })

  it("leaves links and mouse presses alone", async () => {
    setPhone(true)
    renderReply()
    pointer(screen.getByTestId("reply-link"), "pointerdown")
    vi.advanceTimersByTime(800)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()

    pointer(screen.getByTestId("message-parts-text"), "pointerdown", {
      pointerType: "mouse",
    })
    vi.advanceTimersByTime(800)
    expect(screen.queryByTestId("message-action-sheet")).toBeNull()
  })

  it("shows the reply in a selectable view from Select text", async () => {
    setPhone(true)
    renderReply()
    screen.getByTestId("message-action-sheet-trigger").click()
    await settle()
    screen.getByTestId("message-action-sheet-select").click()
    await settle()
    expect(
      screen.getByTestId("message-action-sheet-select-body")
    ).toHaveTextContent("Hello from **Ditto**")
    expect(screen.queryByTestId("message-action-sheet-copy")).toBeNull()
  })
})
