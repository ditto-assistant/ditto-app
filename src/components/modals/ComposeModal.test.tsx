/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockMessage = createSignal("draft")
const mockIsWaitingForResponse = createSignal(false)
const mockIsOpen = createSignal(false)

const mockSetMessage = vi.fn((message: string) => mockMessage[1](message))
const mockHandleSubmit = vi.fn()
const mockSetIsOpen = vi.fn((open: boolean) => mockIsOpen[1](open))
const mockCloseComposeModal = vi.fn(() => mockIsOpen[1](false))
const mockFocusMainInput = vi.fn()

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )

  return {
    PlaneTakeoff: Icon,
    X: Icon,
  }
})

vi.mock("@/lib/hotkeys", () => ({
  createHotkey: vi.fn(),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => (
    <button {...props}>{props.children}</button>
  ),
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { children: JSX.Element }) => <div>{props.children}</div>,
  DialogClose: (props: { children: JSX.Element }) => (
    <button type="button">{props.children}</button>
  ),
  DialogContent: (props: { children: JSX.Element }) => (
    <div>{props.children}</div>
  ),
  DialogDescription: (props: { children: JSX.Element }) => (
    <p>{props.children}</p>
  ),
  DialogHeader: (props: { children: JSX.Element }) => (
    <div>{props.children}</div>
  ),
  DialogTitle: (props: { children: JSX.Element }) => <h2>{props.children}</h2>,
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: mockMessage[0],
    setMessage: mockSetMessage,
    handleSubmit: mockHandleSubmit,
    isWaitingForResponse: mockIsWaitingForResponse[0],
    isOpen: mockIsOpen[0],
    setIsOpen: mockSetIsOpen,
    closeComposeModal: mockCloseComposeModal,
    focusMainInput: mockFocusMainInput,
  }),
}))

const mockPlatformInfo = {
  isMobile: false,
  isMac: false,
  isIOS: false,
}

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mockPlatformInfo,
}))

import ComposeModal from "./ComposeModal"
import type { JSX, ComponentProps } from "@solidjs/web"

const flushEffects = () => Promise.resolve()

type RafEntry = {
  callback: FrameRequestCallback
  canceled: boolean
}

let nextRafId = 1
let rafEntries: Map<number, RafEntry>

function flushRaf() {
  const entries = [...rafEntries.entries()]
  rafEntries.clear()

  for (const [_id, entry] of entries) {
    if (!entry.canceled) {
      entry.callback(performance.now())
    }
  }
}

describe("ComposeModal focus management", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockMessage[1]("draft")
    mockIsWaitingForResponse[1](false)
    mockIsOpen[1](false)
    mockSetMessage.mockClear()
    mockHandleSubmit.mockClear()
    mockSetIsOpen.mockClear()
    mockCloseComposeModal.mockClear()
    mockFocusMainInput.mockClear()

    nextRafId = 1
    rafEntries = new Map()

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextRafId++
      rafEntries.set(id, { callback, canceled: false })
      return id
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      const entry = rafEntries.get(id)
      if (entry) entry.canceled = true
      rafEntries.delete(id)
    })
  })

  afterEach(() => {
    cleanup()
    rafEntries.clear()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("focuses the modal editor through one delayed focus path", async () => {
    render(() => <ComposeModal />)

    mockIsOpen[1](true)
    await flushEffects()

    const textarea = screen.getByPlaceholderText(
      "Message Ditto"
    ) as HTMLTextAreaElement
    const focusSpy = vi.spyOn(textarea, "focus")

    expect(textarea.hasAttribute("autofocus")).toBe(false)
    vi.advanceTimersByTime(49)
    expect(focusSpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(focusSpy).toHaveBeenCalledTimes(1)
  })

  it("does not focus a detached editor when closed before the delay", async () => {
    render(() => <ComposeModal />)

    mockIsOpen[1](true)
    await flushEffects()

    const textarea = screen.getByPlaceholderText(
      "Message Ditto"
    ) as HTMLTextAreaElement
    const focusSpy = vi.spyOn(textarea, "focus")

    mockIsOpen[1](false)
    await flushEffects()

    expect(screen.queryByPlaceholderText("Message Ditto")).toBeNull()

    vi.advanceTimersByTime(50)
    expect(focusSpy).not.toHaveBeenCalled()
    expect(mockFocusMainInput).not.toHaveBeenCalled()

    flushRaf()
    expect(mockFocusMainInput).toHaveBeenCalledTimes(1)
  })

  it("cancels pending main-composer focus when reopened before the RAF", async () => {
    render(() => <ComposeModal />)

    mockIsOpen[1](true)
    await flushEffects()
    mockIsOpen[1](false)
    await flushEffects()
    mockIsOpen[1](true)
    await flushEffects()

    flushRaf()
    expect(mockFocusMainInput).not.toHaveBeenCalled()
  })

  it("moves the caret to the line boundaries on Home/End on Mac", async () => {
    mockPlatformInfo.isMac = true
    mockMessage[1]("first\nsecond line")
    render(() => <ComposeModal />)

    mockIsOpen[1](true)
    await flushEffects()

    const textarea = screen.getByPlaceholderText(
      "Message Ditto"
    ) as HTMLTextAreaElement
    textarea.setSelectionRange(10, 10)

    // false === the native document scroll was prevented.
    expect(fireEvent.keyDown(textarea, { key: "Home" })).toBe(false)
    expect(textarea.selectionStart).toBe(6)

    expect(fireEvent.keyDown(textarea, { key: "End" })).toBe(false)
    expect(textarea.selectionStart).toBe(17)

    mockPlatformInfo.isMac = false
  })
})
