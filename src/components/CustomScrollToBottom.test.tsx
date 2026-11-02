import { render } from "@solidjs/testing-library"
import { createSignal, flush, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CustomScrollToBottom, {
  type ScrollToBottomControl,
} from "./CustomScrollToBottom"

const nativeIOS = vi.hoisted(() => ({ enabled: false }))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativePlatform: () => nativeIOS.enabled,
}))

const rafQueue = new Map<number, FrameRequestCallback>()
let nextFrameId = 0
const resizeObservers: Array<{
  targets: Element[]
  notify: () => void
  disconnect: ReturnType<typeof vi.fn>
}> = []

function setScrollGeometry(
  element: HTMLElement,
  state: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
  }
) {
  Object.defineProperty(element, "scrollTop", {
    get: () => state.scrollTop,
    set: (value: number) => {
      state.scrollTop = value
    },
    configurable: true,
  })
  Object.defineProperty(element, "scrollHeight", {
    get: () => state.scrollHeight,
    configurable: true,
  })
  Object.defineProperty(element, "clientHeight", {
    get: () => state.clientHeight,
    configurable: true,
  })
}

/** A scroll the reader makes themselves: a wheel tick, then its scroll. */
function readerScroll(element: HTMLElement) {
  element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))
  element.dispatchEvent(new Event("scroll"))
}

function flushRaf() {
  while (rafQueue.size > 0) flushNextRaf()
}

function flushNextRaf() {
  const frame = rafQueue.entries().next().value
  if (!frame) return
  rafQueue.delete(frame[0])
  frame[1](performance.now())
  flush()
}

describe("CustomScrollToBottom", () => {
  beforeEach(() => {
    nativeIOS.enabled = false
    rafQueue.clear()
    nextFrameId = 0
    resizeObservers.length = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = ++nextFrameId
      rafQueue.set(id, callback)
      return id
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafQueue.delete(id)
    })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = []
        disconnect = vi.fn()
        constructor(callback: ResizeObserverCallback) {
          resizeObservers.push({
            targets: this.targets,
            disconnect: this.disconnect,
            notify: () => callback([], this as unknown as ResizeObserver),
          })
        }
        observe(target: Element) {
          this.targets.push(target)
        }
      }
    )
    vi.stubGlobal(
      "MutationObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([true, false])(
    "preserves bottom synchronously on viewport resize only for native iOS (%s)",
    (native) => {
      nativeIOS.enabled = native
      const view = render(() => (
        <CustomScrollToBottom scrollViewClassName="messages-scroll-view">
          <div>Chat</div>
        </CustomScrollToBottom>
      ))
      const scrollView = view.container.querySelector<HTMLElement>(
        ".messages-scroll-view"
      )!
      const state = { scrollTop: 1800, scrollHeight: 2400, clientHeight: 600 }
      setScrollGeometry(scrollView, state)
      const observer = resizeObservers.find((item) =>
        item.targets.includes(scrollView.firstElementChild!)
      )!
      try {
        // Adopt measured initial layout without using scrollOnReady's pinning.
        observer.notify()
        flushRaf()
        for (const height of [500, 350, 600]) {
          state.clientHeight = height
          observer.notify()
          // Assert before RAF: the actual component RO must own this write.
          expect(state.scrollTop).toBe(native ? 2400 - height : 1800)
          flushRaf()
        }
      } finally {
        view.unmount()
      }
    }
  )

  it("preserves a native reader's message offset inside the real resize observer", () => {
    nativeIOS.enabled = true
    const view = render(() => (
      <CustomScrollToBottom scrollViewClassName="messages-scroll-view">
        <div class="message-pair" data-message-id="reading-row">
          Reading
        </div>
      </CustomScrollToBottom>
    ))
    const scrollView = view.container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )!
    const row = scrollView.querySelector<HTMLElement>(".message-pair")!
    const state = {
      scrollTop: 900,
      scrollHeight: 2400,
      clientHeight: 600,
      rowTop: 920,
    }
    setScrollGeometry(scrollView, state)
    scrollView.getBoundingClientRect = () =>
      ({ top: 100, bottom: 100 + state.clientHeight }) as DOMRect
    row.getBoundingClientRect = () =>
      ({
        top: 100 + state.rowTop - state.scrollTop,
        bottom: 300 + state.rowTop - state.scrollTop,
      }) as DOMRect
    const observer = resizeObservers.find((item) =>
      item.targets.includes(scrollView.firstElementChild!)
    )!
    try {
      observer.notify()
      flushRaf()
      const before = row.getBoundingClientRect().top
      state.clientHeight = 350
      state.rowTop += 18
      observer.notify()
      expect(state.scrollTop).toBe(918)
      expect(row.getBoundingClientRect().top).toBe(before)
      flushRaf()
      expect(row.getBoundingClientRect().top).toBe(before)
    } finally {
      view.unmount()
    }
  })

  it("coalesces overflow resize checks without inline geometry reads or UI updates", () => {
    const atTop = vi.fn()
    const controls = vi.fn()
    const view = render(() => (
      <CustomScrollToBottom
        scrollViewClassName="messages-scroll-view"
        externalScrollControl
        onAtTopChange={atTop}
        onScrollControlChange={controls}
      >
        <div>Chat</div>
      </CustomScrollToBottom>
    ))
    const scrollView = view.container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )!
    const state = { scrollTop: 180, scrollHeight: 2400, clientHeight: 600 }
    setScrollGeometry(scrollView, state)
    // The overflow observer watches both the viewport and its content. The
    // independent reset guard watches only the viewport and stays untouched.
    const observer = resizeObservers.find((item) =>
      item.targets.includes(scrollView.firstElementChild!)
    )!
    const reads = (["scrollTop", "scrollHeight", "clientHeight"] as const).map(
      (key) => vi.spyOn(scrollView, key, "get")
    )
    const write = vi.spyOn(scrollView, "scrollTop", "set")
    try {
      // Input callers still check synchronously; only the RO delivery defers.
      readerScroll(scrollView)
      flush()
      expect(atTop).toHaveBeenLastCalledWith(false)
      expect(controls.mock.lastCall?.[0]?.visible).toBe(true)
      reads.forEach((read) => read.mockClear())
      atTop.mockClear()
      controls.mockClear()
      state.scrollTop = 0
      state.scrollHeight = 600
      observer.notify()
      observer.notify()
      reads.forEach((read) => expect(read).not.toHaveBeenCalled())
      expect(write).not.toHaveBeenCalled()
      expect(atTop).not.toHaveBeenCalled()
      expect(controls).not.toHaveBeenCalled()
      expect(rafQueue.size).toBe(1)
      flushNextRaf()
      reads.forEach((read) => expect(read).toHaveBeenCalledOnce())
      expect(atTop).toHaveBeenLastCalledWith(true)
      expect(controls.mock.lastCall?.[0]?.visible).toBe(false)
      expect(write).not.toHaveBeenCalled()
      expect(rafQueue.size).toBe(0)
      observer.notify()
      expect(rafQueue.size).toBe(1)
    } finally {
      view.unmount()
    }
  })

  it("cancels a queued overflow check on cleanup before it can read detached geometry", () => {
    const view = render(() => (
      <CustomScrollToBottom scrollViewClassName="messages-scroll-view">
        <div>Chat</div>
      </CustomScrollToBottom>
    ))
    const scrollView = view.container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )!
    setScrollGeometry(scrollView, {
      scrollTop: 0,
      scrollHeight: 1200,
      clientHeight: 600,
    })
    const observer = resizeObservers.find((item) =>
      item.targets.includes(scrollView.firstElementChild!)
    )!
    const read = vi.spyOn(scrollView, "scrollHeight", "get")
    observer.notify()
    const frame = rafQueue.keys().next().value
    expect(frame).toBeDefined()
    view.unmount()
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(frame)
    read.mockClear()
    flushRaf()
    expect(read).not.toHaveBeenCalled()
    expect(rafQueue.size).toBe(0)
  })

  it("scrolls to bottom when mounted with content already ready", async () => {
    const state = {
      scrollTop: 0,
      scrollHeight: 2400,
      clientHeight: 600,
    }

    const { container } = render(() => (
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        scrollOnReady
        resetKey="thread-1"
      >
        <div>Loaded chat</div>
      </CustomScrollToBottom>
    ))

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    await Promise.resolve()
    flushRaf()

    expect(state.scrollTop).toBe(1800)
  })

  it("retries the initial bottom scroll until overflow is measurable", async () => {
    const state = {
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
    }

    const { container } = render(() => (
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        scrollOnReady
        resetKey="thread-1"
      >
        <div>Loaded chat</div>
      </CustomScrollToBottom>
    ))

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    await Promise.resolve()
    flushNextRaf()

    expect(state.scrollTop).toBe(0)

    state.scrollHeight = 2400
    flushNextRaf()

    expect(state.scrollTop).toBe(1800)
  })

  it("does not spend the ready guard when readiness is withdrawn before the frame", async () => {
    const state = {
      scrollTop: 0,
      scrollHeight: 2400,
      clientHeight: 600,
    }
    let setReady!: Setter<boolean>

    const { container } = render(() => {
      const [ready, updateReady] = createSignal(true)
      setReady = updateReady

      return (
        <CustomScrollToBottom
          class="messages-container"
          scrollViewClassName="messages-scroll-view"
          scrollOnReady={ready()}
          resetKey="thread-1"
        >
          <div>Loaded chat</div>
        </CustomScrollToBottom>
      )
    })

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    await Promise.resolve()
    setReady(false)
    await Promise.resolve()
    flushRaf()

    expect(state.scrollTop).toBe(0)

    setReady(true)
    await Promise.resolve()
    flushNextRaf()

    expect(state.scrollTop).toBe(1800)
  })

  it("restores an accidental top reset after the ready bottom scroll", async () => {
    const state = {
      scrollTop: 0,
      scrollHeight: 2400,
      clientHeight: 600,
    }

    const { container } = render(() => (
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        scrollOnReady
        resetKey="thread-1"
      >
        <div>Loaded chat</div>
      </CustomScrollToBottom>
    ))

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    await Promise.resolve()
    flushNextRaf()

    expect(state.scrollTop).toBe(1800)

    state.scrollTop = 0
    scrollView!.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(1800)
  })

  it("scrolls to the latest content when a request key changes", async () => {
    const state = {
      scrollTop: 0,
      scrollHeight: 2400,
      clientHeight: 600,
    }
    let requestScroll!: Setter<string | null>

    const { container } = render(() => {
      const [scrollRequestKey, setScrollRequestKey] = createSignal<
        string | null
      >(null)
      requestScroll = setScrollRequestKey

      return (
        <CustomScrollToBottom
          class="messages-container"
          scrollViewClassName="messages-scroll-view"
          scrollRequestKey={scrollRequestKey()}
          resetKey="thread-1"
        >
          <div>Onboarding card</div>
        </CustomScrollToBottom>
      )
    })

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    await Promise.resolve()
    requestScroll("onboarding-4")
    await Promise.resolve()
    flushRaf()

    expect(state.scrollTop).toBe(1800)
  })

  it("keeps the jump affordance available while the reader scrolls up", async () => {
    const state = {
      scrollTop: 1800,
      scrollHeight: 2400,
      clientHeight: 600,
    }
    const controls: Array<ScrollToBottomControl | null> = []

    const { container } = render(() => (
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        externalScrollControl
        onScrollControlChange={(nextControl) => {
          controls.push(nextControl)
        }}
      >
        <div>Loaded chat</div>
      </CustomScrollToBottom>
    ))

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    readerScroll(scrollView!)
    state.scrollTop = 900
    readerScroll(scrollView!)
    await Promise.resolve()

    expect(controls.at(-1)?.visible).toBe(true)
    expect(container.querySelector(".follow-button")).toBeNull()

    state.scrollTop = 1020
    readerScroll(scrollView!)
    await Promise.resolve()

    expect(controls.at(-1)?.visible).toBe(true)
    expect(container.querySelector(".follow-button")).toBeNull()

    state.scrollTop = 1800
    readerScroll(scrollView!)
    await Promise.resolve()

    expect(controls.at(-1)?.visible).toBe(false)
  })

  it("does not flash the jump control for layout the reader did not cause", async () => {
    vi.useFakeTimers()
    try {
      const state = { scrollTop: 1800, scrollHeight: 2400, clientHeight: 600 }
      const visible: boolean[] = []
      const { container } = render(() => (
        <CustomScrollToBottom
          scrollViewClassName="messages-scroll-view"
          externalScrollControl
          onScrollControlChange={(control) => {
            if (control) visible.push(control.visible)
          }}
        >
          <div>Chat</div>
        </CustomScrollToBottom>
      ))
      const scrollView = container.querySelector<HTMLElement>(
        ".messages-scroll-view"
      )!
      setScrollGeometry(scrollView, state)

      // A send appends the prompt, then the follow-scroll lands; the buffer
      // collapse at the end of a reply alternates the same way frame by frame.
      for (let frame = 0; frame < 6; frame++) {
        state.scrollHeight = frame % 2 === 0 ? 3200 : 2400
        scrollView.dispatchEvent(new Event("scroll"))
        await Promise.resolve()
        vi.advanceTimersByTime(16)
      }
      vi.advanceTimersByTime(1_000)
      await Promise.resolve()

      expect(visible).not.toContain(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows the jump control once an away state the reader did not cause settles", async () => {
    vi.useFakeTimers()
    try {
      const state = { scrollTop: 1800, scrollHeight: 2400, clientHeight: 600 }
      let visible: boolean | undefined
      const { container } = render(() => (
        <CustomScrollToBottom
          scrollViewClassName="messages-scroll-view"
          externalScrollControl
          onScrollControlChange={(control) => {
            visible = control?.visible
          }}
        >
          <div>Chat</div>
        </CustomScrollToBottom>
      ))
      const scrollView = container.querySelector<HTMLElement>(
        ".messages-scroll-view"
      )!
      setScrollGeometry(scrollView, state)

      state.scrollHeight = 3200
      scrollView.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      expect(visible).toBe(false)

      vi.advanceTimersByTime(200)
      await Promise.resolve()
      expect(visible).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("updates the external jump control when streamed text changes overflow", async () => {
    vi.useFakeTimers()
    let notifyMutation!: MutationCallback
    let observedOptions!: MutationObserverInit
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(callback: MutationCallback) {
          notifyMutation = callback
        }
        observe(_target: Node, options: MutationObserverInit) {
          observedOptions = options
        }
        disconnect() {}
      }
    )

    try {
      const state = { scrollTop: 0, scrollHeight: 600, clientHeight: 600 }
      const controls: ScrollToBottomControl[] = []
      const { container } = render(() => (
        <CustomScrollToBottom
          scrollViewClassName="messages-scroll-view"
          externalScrollControl
          isStreaming
          onScrollControlChange={(control) => {
            if (control) controls.push(control)
          }}
        >
          <div>Streaming reply</div>
        </CustomScrollToBottom>
      ))
      const scrollView = container.querySelector<HTMLElement>(
        ".messages-scroll-view"
      )!
      setScrollGeometry(scrollView, state)

      state.scrollHeight = 1400
      state.scrollTop = 500
      notifyMutation([], {} as MutationObserver)
      // The 80 ms mutation debounce, then the jump control's settle window:
      // nothing the reader did moved them away.
      vi.advanceTimersByTime(80 + 200)
      await Promise.resolve()

      expect(observedOptions.characterData).toBe(true)
      expect(controls.at(-1)?.visible).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("reports the oldest edge for an external header control", async () => {
    const state = {
      scrollTop: 180,
      scrollHeight: 2400,
      clientHeight: 600,
    }
    const topReadings: boolean[] = []

    const { container } = render(() => (
      <CustomScrollToBottom
        class="messages-container"
        scrollViewClassName="messages-scroll-view"
        onAtTopChange={(atTop) => topReadings.push(atTop)}
      >
        <div>Loaded chat</div>
      </CustomScrollToBottom>
    ))

    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    expect(scrollView).not.toBeNull()
    setScrollGeometry(scrollView!, state)

    scrollView!.dispatchEvent(new Event("scroll"))
    await Promise.resolve()
    expect(topReadings.at(-1)).toBe(false)

    state.scrollTop = 0
    scrollView!.dispatchEvent(new Event("scroll"))
    await Promise.resolve()
    expect(topReadings.at(-1)).toBe(true)
  })

  // Seen on production: Jump to latest during a reply that had not started
  // writing landed on a blank feed, the viewport sitting inside the buffer.
  it("jumps to the latest message, not into the empty buffer below it", async () => {
    const state = { scrollTop: 200, scrollHeight: 2000, clientHeight: 600 }
    let activate: (() => void) | undefined
    const { container } = render(() => (
      <CustomScrollToBottom
        scrollViewClassName="messages-scroll-view"
        externalScrollControl
        isStreaming
        onScrollControlChange={(control) => {
          activate = control?.activate
        }}
      >
        <div class="messages-list">Chat</div>
      </CustomScrollToBottom>
    ))
    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )!
    const list = scrollView.firstElementChild as HTMLElement
    setScrollGeometry(scrollView, state)
    const scrollTo = vi.fn()
    scrollView.scrollTo = scrollTo as unknown as typeof scrollView.scrollTo

    list.style.setProperty("--gesture-buffer", "600px")
    activate?.()
    // 2000 tall, 600 of it buffer: the last message ends at 1400, so it sits
    // at the bottom of a 600px viewport when scrollTop is 800.
    expect(scrollTo.mock.calls.at(-1)?.[0]).toMatchObject({ top: 800 })

    // No buffer (nothing streaming): the end of the scroller, as before.
    list.style.setProperty("--gesture-buffer", "0px")
    activate?.()
    expect(scrollTo.mock.calls.at(-1)?.[0]).toMatchObject({ top: 1400 })
  })

  it("offers Jump to latest only while something below is more than the empty gesture buffer", async () => {
    const state = { scrollTop: 1000, scrollHeight: 2000, clientHeight: 600 }
    let visible: boolean | undefined
    const { container } = render(() => (
      <CustomScrollToBottom
        scrollViewClassName="messages-scroll-view"
        externalScrollControl
        onScrollControlChange={(control) => {
          visible = control?.visible
        }}
      >
        <div class="messages-list">Chat</div>
      </CustomScrollToBottom>
    ))
    const scrollView = container.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )!
    const list = scrollView.firstElementChild as HTMLElement
    setScrollGeometry(scrollView, state)

    // 400px below the viewport, all of it the streaming buffer: the last
    // message (and the chip under it) is in view.
    list.style.setProperty("--gesture-buffer", "400px")
    scrollView.dispatchEvent(new Event("scroll"))
    await Promise.resolve()
    expect(visible).toBe(false)

    // Reading higher up: the last message is below the viewport.
    state.scrollTop = 500
    readerScroll(scrollView)
    await Promise.resolve()
    expect(visible).toBe(true)

    // Space below that shrinks away under the reader (the list's padding
    // collapsing) scrolls nothing, so only the list's border box says so.
    list.style.setProperty("--gesture-buffer", "0px")
    state.scrollTop = 1000
    readerScroll(scrollView)
    await Promise.resolve()
    expect(visible).toBe(true)
    state.scrollHeight = 1600
    const bufferObserver = resizeObservers.at(-1)!
    expect(bufferObserver.targets).toContain(list)
    bufferObserver.notify()
    flushRaf()
    expect(visible).toBe(false)
  })
})
