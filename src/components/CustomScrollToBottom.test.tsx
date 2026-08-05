import { render } from "@solidjs/testing-library"
import { createSignal, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CustomScrollToBottom from "./CustomScrollToBottom"

const rafQueue: FrameRequestCallback[] = []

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

function flushRaf() {
  while (rafQueue.length > 0) {
    const callback = rafQueue.shift()
    callback?.(performance.now())
  }
}

function flushNextRaf() {
  const callback = rafQueue.shift()
  callback?.(performance.now())
}

describe("CustomScrollToBottom", () => {
  beforeEach(() => {
    rafQueue.length = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafQueue.push(callback)
      return rafQueue.length
    })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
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
})
