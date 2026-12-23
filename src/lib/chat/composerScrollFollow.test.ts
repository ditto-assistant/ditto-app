import { afterEach, describe, expect, it, vi } from "vitest"

import type { ComposerTextElement } from "@/lib/chat/composerField"
import {
  COMPOSER_SCROLL_BOTTOM_TOLERANCE_PX,
  COMPOSER_SPEECH_RESUME_SILENCE_MS,
  createComposerScrollFollow,
  isComposerCaretAtEnd,
} from "@/lib/chat/composerScrollFollow"

function createMockComposerElement(
  options: {
    value?: string
    selectionStart?: number | null
    selectionEnd?: number | null
    clientHeight?: number
    scrollHeight?: number
    scrollTop?: number
  } = {}
) {
  const el = document.createElement("textarea")
  document.body.appendChild(el)

  let clientHeight = options.clientHeight ?? 200
  let scrollHeight = options.scrollHeight ?? 200
  let scrollTop = options.scrollTop ?? 0
  let scrollTopWrites = 0

  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => clientHeight,
  })
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => scrollHeight,
  })
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (next: number) => {
      scrollTopWrites += 1
      const maxScroll = Math.max(0, scrollHeight - clientHeight)
      scrollTop = Math.max(0, Math.min(maxScroll, next))
    },
  })

  el.value = options.value ?? ""
  if (
    options.selectionStart !== undefined ||
    options.selectionEnd !== undefined
  ) {
    const start = options.selectionStart ?? el.value.length
    const end = options.selectionEnd ?? start
    el.setSelectionRange(start, end)
  }

  return {
    el: el as unknown as ComposerTextElement,
    setGeometry(next: { clientHeight?: number; scrollHeight?: number }) {
      if (next.clientHeight !== undefined) clientHeight = next.clientHeight
      if (next.scrollHeight !== undefined) scrollHeight = next.scrollHeight
    },
    setUserScrollTop(next: number) {
      const maxScroll = Math.max(0, scrollHeight - clientHeight)
      scrollTop = Math.max(0, Math.min(maxScroll, next))
    },
    getScrollTopWrites: () => scrollTopWrites,
    resetWriteCount: () => {
      scrollTopWrites = 0
    },
    cleanup: () => el.remove(),
  }
}

describe("composerScrollFollow", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    vi.restoreAllMocks()
  })

  it("does not force layout to snapshot a reset field on a thread change", () => {
    const { el } = createMockComposerElement()
    const controller = createComposerScrollFollow()
    controller.reset()
    const reads = (["clientHeight", "scrollHeight", "scrollTop"] as const).map(
      (key) => vi.spyOn(el, key, "get")
    )
    const write = vi.fn()
    controller.preserveScrollAcrossWrite(el, write)
    expect(write).toHaveBeenCalledOnce()
    for (const read of reads) expect(read).not.toHaveBeenCalled()
  })

  it("does not touch scrollTop or layout for a short non-overflowing prompt", () => {
    const mock = createMockComposerElement({
      value: "Short prompt",
      clientHeight: 44,
      scrollHeight: 44,
    })
    const onWritten = vi.fn()
    const controller = createComposerScrollFollow({
      onScrollTopWritten: onWritten,
    })

    controller.onDictationStart(mock.el)
    controller.onDictationText(mock.el)
    mock.el.setSelectionRange(mock.el.value.length, mock.el.value.length)
    controller.onInput(mock.el)

    expect(mock.el.scrollTop).toBe(0)
    expect(mock.getScrollTopWrites()).toBe(0)
    expect(onWritten).not.toHaveBeenCalled()
    expect(controller.isPausedByUser()).toBe(false)
    controller.reset()
  })

  it("scrolls to the bottom as dictated text overflows the box", () => {
    const mock = createMockComposerElement({
      value: "Opening line",
      clientHeight: 200,
      scrollHeight: 200,
    })
    const written: number[] = []
    const controller = createComposerScrollFollow({
      onScrollTopWritten: (top) => written.push(top),
    })

    controller.onDictationStart(mock.el)
    expect(mock.el.scrollTop).toBe(0)

    mock.el.value = "Opening line " + "dictated sentence ".repeat(30)
    mock.setGeometry({ scrollHeight: 360 })
    controller.onDictationText(mock.el, { allowSilenceResume: true })

    expect(mock.el.scrollTop).toBe(160)
    expect(written.at(-1)).toBe(160)

    mock.el.value += "latest spoken words"
    mock.setGeometry({ scrollHeight: 480 })
    controller.onDictationText(mock.el, { allowSilenceResume: true })

    expect(mock.el.scrollTop).toBe(280)
    expect(written.at(-1)).toBe(280)
    controller.reset()
  })

  it("follows the caret while typing at the end, and does not hijack mid-text edits", () => {
    const mock = createMockComposerElement({
      value: "Long text ".repeat(40),
      clientHeight: 200,
      scrollHeight: 420,
      scrollTop: 180,
    })
    const controller = createComposerScrollFollow()

    // Caret at end: follows to bottom (maxScroll = 220)
    mock.el.setSelectionRange(mock.el.value.length, mock.el.value.length)
    expect(isComposerCaretAtEnd(mock.el)).toBe(true)
    controller.onInput(mock.el)
    expect(mock.el.scrollTop).toBe(220)

    // Caret moved to the middle: typing there must NOT jump scrollTop to bottom
    mock.setUserScrollTop(40)
    mock.el.setSelectionRange(10, 10)
    expect(isComposerCaretAtEnd(mock.el)).toBe(false)
    mock.setGeometry({ scrollHeight: 450 })
    controller.onInput(mock.el)
    expect(mock.el.scrollTop).toBe(40)
    controller.reset()
  })

  it("stops following on deliberate user scroll-up and preserves reading offset across dictation writes", () => {
    let clock = 1_000
    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 440,
    })
    const controller = createComposerScrollFollow({ now: () => clock })

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(240)

    // User scrolls up to read earlier lines
    clock += 100
    mock.setUserScrollTop(30)
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(true)

    // Subsequent dictation updates arrive continuously: must NOT fight scroll
    clock += 200
    controller.preserveScrollAcrossWrite(mock.el, () => {
      // Simulate TipTap setContent momentarily resetting scrollTop to 0
      mock.el.value += " more words"
      mock.setGeometry({ scrollHeight: 500 })
      mock.setUserScrollTop(0)
    })
    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(30)
    expect(controller.isPausedByUser()).toBe(true)

    // Returning to the bottom resumes following
    clock += 200
    mock.setUserScrollTop(300 - COMPOSER_SCROLL_BOTTOM_TOLERANCE_PX + 2)
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(false)

    clock += 100
    mock.setGeometry({ scrollHeight: 560 })
    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(360)
    controller.reset()
  })

  it("resumes following when user starts speaking again (new dictation start or speech after quiet pause)", () => {
    let clock = 10_000
    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 420,
    })
    const controller = createComposerScrollFollow({ now: () => clock })

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(220)

    // User scrolls up during dictation
    clock += 100
    mock.setUserScrollTop(25)
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(true)

    // 1. Explicit restart of dictation immediately resumes following
    controller.onDictationStart(mock.el)
    expect(controller.isPausedByUser()).toBe(false)
    expect(mock.el.scrollTop).toBe(220)

    // 2. Scroll up again, wait through silence >= speechResumeSilenceMs, then speak again
    clock += 100
    mock.setUserScrollTop(20)
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(true)

    clock += COMPOSER_SPEECH_RESUME_SILENCE_MS
    mock.setGeometry({ scrollHeight: 480 })
    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(controller.isPausedByUser()).toBe(false)
    expect(mock.el.scrollTop).toBe(280)
    controller.reset()
  })

  it("ignores stale async scroll events from our own programmatic write after scrollHeight grows", () => {
    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 400,
    })
    const controller = createComposerScrollFollow()

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(200)

    // Before the browser dispatches the async scroll event for scrollTop=200,
    // scrollHeight increases so 200 is no longer within bottomTolerancePx of 260.
    mock.setGeometry({ scrollHeight: 460 })
    controller.onScroll(mock.el)

    expect(controller.isPausedByUser()).toBe(false)

    // Next update still follows smoothly to 260
    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(260)
    controller.reset()
  })

  it("treats a 1px user scroll away from the last programmatic position as deliberate user scroll-up", () => {
    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 400,
    })
    const controller = createComposerScrollFollow()

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(200)

    // Content grows so old scrollTop (200) is > 12px from bottom (260),
    // and the user moves scrollTop by 1px to 199.
    mock.setGeometry({ scrollHeight: 460 })
    mock.setUserScrollTop(199)
    controller.onScroll(mock.el)

    expect(controller.isPausedByUser()).toBe(true)
    controller.reset()
  })

  it("marks restored scroll offsets in preserveScrollAcrossWrite as programmatic so async scroll events do not delay silence resume", () => {
    let clock = 10_000
    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 420,
    })
    const controller = createComposerScrollFollow({ now: () => clock })

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(220)

    // User scrolls up to 30 at t=10_100
    clock += 100
    mock.setUserScrollTop(30)
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(true)

    // A write runs at t=10_200, momentarily resets scrollTop to 0, and
    // preserveScrollAcrossWrite restores it to 30.
    clock += 100
    controller.preserveScrollAcrossWrite(mock.el, () => {
      mock.setGeometry({ scrollHeight: 480 })
      mock.setUserScrollTop(0)
    })
    expect(mock.el.scrollTop).toBe(30)

    // Browser delivers the async scroll event for the restored offset 1_400ms later
    // (total 1_500ms after the user's real scroll-up). That async event must NOT
    // refresh lastUserScrollUpAt.
    clock += COMPOSER_SPEECH_RESUME_SILENCE_MS - 100
    controller.onScroll(mock.el)
    expect(controller.isPausedByUser()).toBe(true)

    // Fresh speech arrives right after the 1_500ms quiet window -> resumes immediately.
    clock += 100
    mock.setGeometry({ scrollHeight: 540 })
    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(controller.isPausedByUser()).toBe(false)
    expect(mock.el.scrollTop).toBe(340)
    controller.reset()
  })

  it("cancels pending rAF follow when user scrolls up before the next frame", () => {
    let rafCallback: FrameRequestCallback | null = null
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallback = cb
      return 1
    })
    vi.stubGlobal("cancelAnimationFrame", () => {
      rafCallback = null
    })

    const mock = createMockComposerElement({
      value: "Line ".repeat(50),
      clientHeight: 200,
      scrollHeight: 400,
    })
    const controller = createComposerScrollFollow()

    controller.onDictationText(mock.el, { allowSilenceResume: true })
    expect(mock.el.scrollTop).toBe(200)
    expect(rafCallback).not.toBeNull()

    // User scrolls up before the rAF runs
    mock.setUserScrollTop(40)
    controller.onScroll(mock.el)
    expect(rafCallback).toBeNull()
    expect(mock.el.scrollTop).toBe(40)

    vi.unstubAllGlobals()
    controller.reset()
  })
})
