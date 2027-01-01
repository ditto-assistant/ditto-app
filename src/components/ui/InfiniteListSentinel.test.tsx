import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { InfiniteListSentinel } from "./InfiniteListSentinel"

/**
 * happy-dom ships no IntersectionObserver, and the component deliberately
 * degrades to its button when the API is missing — so the scroll path needs a
 * controllable stub to be exercised at all.
 */
const observers = new Set<IntersectionObserverCallback>()
const observerOptions: Array<IntersectionObserverInit | undefined> = []

function installObserver() {
  class StubIntersectionObserver {
    constructor(
      private readonly callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit
    ) {
      observers.add(this.callback)
      observerOptions.push(options)
    }
    observe() {}
    unobserve() {}
    disconnect() {
      observers.delete(this.callback)
    }
    takeRecords(): IntersectionObserverEntry[] {
      return []
    }
  }
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver)
}

/** The user scrolls the list. Nothing auto-loads before this happens. */
async function userScrolls() {
  document.dispatchEvent(new Event("scroll"))
  await waitFor(() => expect(observers.size).toBe(1))
}

/** Every armed sentinel sees its bottom enter the viewport. */
function scrollBottomIntoView() {
  for (const callback of [...observers]) {
    callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      undefined as unknown as IntersectionObserver
    )
  }
}

describe("InfiniteListSentinel", () => {
  beforeEach(() => {
    observers.clear()
    observerOptions.length = 0
    installObserver()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    observers.clear()
    observerOptions.length = 0
  })

  it("does not auto-load anything until the user actually scrolls", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="chats"
      />
    ))

    // A sentinel that mounts inside rootMargin — a short list, or a drawer
    // that just opened — must not arm. Auto-paging on mount would defeat the
    // bounded startup the sidebar depends on: the V2 hierarchy scenario saw
    // all 11 of an agent's threads arrive on the "first page" this way.
    await waitFor(() => expect(observers.size).toBe(0))
    scrollBottomIntoView()
    expect(fetchNext).not.toHaveBeenCalled()
    expect(
      document.querySelector("[data-infinite-sentinel]")
    ).not.toHaveAttribute("data-auto-armed")

    await userScrolls()
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it("loads the next page when the bottom of the list scrolls into view", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="chats"
      />
    ))

    await userScrolls()
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it("arms from the list's own scroller, not just the document", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <div
        data-testid="scroller"
        style={{ "overflow-y": "auto", height: "100px" }}
      >
        <InfiniteListSentinel
          hasMore={() => true}
          isFetching={() => false}
          fetchNext={fetchNext}
          label="chats"
        />
      </div>
    ))

    // The app shell is fixed and every surface scrolls an inner container, so
    // `document` never fires a scroll event at all. The sentinel used to pick
    // its listener target by asking which ancestor was ALREADY overflowing —
    // at mount, before the list had been filled, which is never — and settled
    // on the document. Auto-paging then never armed anywhere: on a phone the
    // chats surface stopped at its first page, and the desktop rail, whose
    // control is visually hidden, had no way to load older chats at all.
    const scroller = screen.getByTestId("scroller")
    // happy-dom lays nothing out, so say so explicitly: a container only
    // counts as the list's scroller once it actually overflows.
    Object.defineProperty(scroller, "scrollHeight", { value: 900 })
    Object.defineProperty(scroller, "clientHeight", { value: 300 })
    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(1))
    expect(observerOptions.at(-1)).toEqual({
      root: scroller,
      rootMargin: "600px 0px",
    })
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it("never starts a second page while one is in flight", async () => {
    const fetchNext = vi.fn()
    const [fetching, setFetching] = createSignal(false)
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={fetching}
        fetchNext={fetchNext}
        label="chats"
      />
    ))

    await userScrolls()
    setFetching(true)
    // A fetch in flight disarms the observer entirely, and even a callback
    // that arrives late must not queue another page.
    await waitFor(() => expect(observers.size).toBe(0))
    scrollBottomIntoView()
    expect(fetchNext).not.toHaveBeenCalled()
  })

  it("stops automatic loading after the bounded budget, and the button still works", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="chats"
        maxAutoPages={2}
      />
    ))

    await userScrolls()
    scrollBottomIntoView()
    await waitFor(() => expect(observers.size).toBe(1))
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(2)

    // Budget spent: the sentinel disarms rather than paging the whole history
    // for a user who simply kept scrolling.
    await waitFor(() => expect(observers.size).toBe(0))
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(2)
    expect(
      document.querySelector('[data-auto-exhausted="true"]')
    ).toBeInTheDocument()

    // An explicit action still works, and re-arms the budget: the user has
    // said they want to keep going.
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older chats" })
    )
    expect(fetchNext).toHaveBeenCalledTimes(3)
    await waitFor(() => expect(observers.size).toBe(1))
  })

  it("keeps a working control when IntersectionObserver is unavailable", async () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="chats"
      />
    ))

    // Also the path for a list too short to scroll at all: the button is the
    // only way to page, so it must work without any scroll having happened.
    const button = screen.getByRole("button", { name: "Load older chats" })
    await fireEvent.click(button)
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it("keeps the quiet pagination control outside clipped screen-reader-only content", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="chats"
        quiet
      />
    ))

    // A clipped observer target no longer tracks the list's actual bottom;
    // its button also strands pointer users once the automatic budget expires.
    const container = document.querySelector("[data-infinite-sentinel]")
    expect(container?.closest(".sr-only")).toBeNull()
    const button = screen.getByRole("button", { name: "Load older chats" })
    expect(button.closest(".sr-only")).toBeNull()
    await fireEvent.click(button)
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it.each([
    ["Load older chats", false],
    ["Retry loading chats", true],
  ] as const)(
    "prevents held Enter from activating %s twice",
    async (name, failed) => {
      const fetchNext = vi.fn()
      render(() => (
        <InfiniteListSentinel
          hasMore={() => true}
          isFetching={() => false}
          isError={() => failed}
          fetchNext={fetchNext}
          label="chats"
        />
      ))
      const button = screen.getByRole("button", { name })
      button.focus()
      const repeat = { key: "Enter", repeat: true }
      expect(await fireEvent.keyDown(button, repeat)).toBe(false)
      expect(
        await fireEvent.keyDown(button, { ...repeat, isComposing: true })
      ).toBe(true)
      expect(await fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      expect(await fireEvent.keyDown(button, { key: " " })).toBe(true)
      await fireEvent.click(button)
      expect(fetchNext).toHaveBeenCalledOnce()
    }
  )

  it("does not auto-retry a failed lane, but offers an explicit retry", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        isError={() => true}
        fetchNext={fetchNext}
        label="chats"
      />
    ))

    // A failed lane must never be armed, even after a scroll: otherwise
    // sitting at the bottom spins requests against a server that just failed.
    document.dispatchEvent(new Event("scroll"))
    await waitFor(() => expect(observers.size).toBe(0))
    scrollBottomIntoView()
    expect(fetchNext).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Retry loading chats" })
    )
    expect(fetchNext).toHaveBeenCalledOnce()
  })

  it("disconnects its intersection observer when unmounted", async () => {
    const { unmount } = render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={vi.fn()}
        label="chats"
      />
    ))
    await userScrolls()
    expect(observers.size).toBe(1)
    unmount()
    expect(observers.size).toBe(0)
  })

  it("hides the manual button while auto-paging, shows a spinner when loading, and reveals fallback when exhausted or unscrollable", async () => {
    const fetchNext = vi.fn()
    const [fetching, setFetching] = createSignal(false)
    render(() => (
      <div
        data-testid="scroller"
        style={{ "overflow-y": "auto", height: "300px" }}
      >
        <InfiniteListSentinel
          hasMore={() => true}
          isFetching={fetching}
          fetchNext={fetchNext}
          label="apps"
          loadLabel="Load more"
          loadAriaLabel="Load more apps"
          loadingLabel="Loading apps…"
          retryAriaLabel="Retry loading apps"
          maxAutoPages={1}
          rootMargin="800px 0px"
          hideButtonWhileAuto
        />
      </div>
    ))

    const button = screen.getByRole("button", { name: "Load more apps" })
    // Visually hidden during normal auto-scroll, but still focusable via keyboard.
    expect(button.closest(".sr-only")).not.toBeNull()
    expect(button.closest(".sr-only")?.className).toContain(
      "focus-within:not-sr-only"
    )
    // Observed sentinel wrapper itself stays in normal flow (never sr-only).
    const sentinel = document.querySelector("[data-infinite-sentinel]")
    expect(sentinel?.className).not.toContain("sr-only")

    // Loading state shows the visual status spinner while keeping the sr-only
    // button mounted and keyboard-focusable (aria-disabled rather than native
    // disabled, so leaving/re-entering tab order during a fetch still works).
    setFetching(true)
    await waitFor(() => {
      const loadingButton = screen.getByRole("button", {
        name: "Loading apps…",
      })
      expect(loadingButton).toBe(button)
      expect(loadingButton).toHaveAttribute("aria-disabled", "true")
      expect(loadingButton).not.toBeDisabled()
      expect(loadingButton.closest(".sr-only")).not.toBeNull()
    })
    expect(screen.getAllByText("Loading…").length).toBeGreaterThanOrEqual(1)
    setFetching(false)

    // Scroll inner container -> observer uses the container as root with 800px margin.
    const scroller = screen.getByTestId("scroller")
    Object.defineProperty(scroller, "scrollHeight", {
      value: 1200,
      configurable: true,
    })
    Object.defineProperty(scroller, "clientHeight", {
      value: 300,
      configurable: true,
    })
    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(1))
    expect(observerOptions.at(-1)).toEqual({
      root: scroller,
      rootMargin: "800px 0px",
    })

    // First automatic page exhausts maxAutoPages={1} and reveals the fallback button.
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledOnce()
    await waitFor(() => {
      const visibleButton = screen.getByRole("button", {
        name: "Load more apps",
      })
      expect(visibleButton).toBe(button)
      expect(visibleButton.closest(".sr-only")).toBeNull()
    })

    // While the manual fallback button is visible (e.g. exhausted budget or
    // non-overflowing list), starting a fetch keeps that button mounted and
    // preserves keyboard focus across the fetch.
    const manualButton = screen.getByRole("button", { name: "Load more apps" })
    manualButton.focus()
    setFetching(true)
    await waitFor(() => {
      const loadingButton = screen.getByRole("button", {
        name: "Loading apps…",
      })
      expect(loadingButton).toBe(manualButton)
      expect(document.activeElement).toBe(manualButton)
      expect(loadingButton).toHaveAttribute("aria-disabled", "true")
    })
  })

  it("keeps the focused auto-hidden load button mounted and focused during fetch", async () => {
    const [fetching, setFetching] = createSignal(false)
    const fetchNext = vi.fn(() => setFetching(true))
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={fetching}
        fetchNext={fetchNext}
        label="apps"
        loadLabel="Load more"
        loadAriaLabel="Load more apps"
        loadingLabel="Loading apps…"
        hideButtonWhileAuto
      />
    ))

    const button = screen.getByRole("button", { name: "Load more apps" })
    button.focus()
    expect(document.activeElement).toBe(button)

    // Activating the focused sr-only button starts a fetch without unmounting
    // the button or dropping focus to document.body.
    await fireEvent.click(button)
    expect(fetchNext).toHaveBeenCalledOnce()
    await waitFor(() => {
      const loadingButton = screen.getByRole("button", {
        name: "Loading apps…",
      })
      expect(loadingButton).toBe(button)
      expect(document.activeElement).toBe(button)
      expect(loadingButton).toHaveAttribute("aria-disabled", "true")
      expect(loadingButton).not.toBeDisabled()
    })

    // Repeated activation while fetching stays a no-op.
    await fireEvent.click(button)
    expect(fetchNext).toHaveBeenCalledOnce()

    setFetching(false)
    await waitFor(() => {
      const readyButton = screen.getByRole("button", {
        name: "Load more apps",
      })
      expect(readyButton).toBe(button)
      expect(document.activeElement).toBe(button)
    })
  })

  it("resets automatic paging and scroll latch when resetKey changes", async () => {
    const fetchNext = vi.fn()
    const [key, setKey] = createSignal("all")
    render(() => (
      <InfiniteListSentinel
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={fetchNext}
        label="apps"
        maxAutoPages={1}
        resetKey={key}
      />
    ))

    await userScrolls()
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(
        document.querySelector('[data-auto-exhausted="true"]')
      ).toBeInTheDocument()
    )

    // Changing query/filter resets both the budget and the scroll latch.
    setKey("category:crm")
    await waitFor(() => {
      expect(observers.size).toBe(0)
      expect(
        document.querySelector("[data-auto-exhausted]")
      ).not.toBeInTheDocument()
      expect(
        document.querySelector("[data-auto-armed]")
      ).not.toBeInTheDocument()
    })

    await userScrolls()
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(2)
  })

  it("pauses auto-fetching after maxAutoPagesPerScroll until the user scrolls again, revealing the manual fallback", async () => {
    const fetchNext = vi.fn()
    render(() => (
      <div
        data-testid="scroller"
        style={{ "overflow-y": "auto", height: "300px" }}
      >
        <InfiniteListSentinel
          hasMore={() => true}
          isFetching={() => false}
          fetchNext={fetchNext}
          label="apps"
          loadLabel="Load more"
          loadAriaLabel="Load more apps"
          maxAutoPages={30}
          maxAutoPagesPerScroll={2}
          hideButtonWhileAuto
        />
      </div>
    ))

    const scroller = screen.getByTestId("scroller")
    let top = 200
    Object.defineProperty(scroller, "scrollHeight", {
      value: 2000,
      configurable: true,
    })
    Object.defineProperty(scroller, "clientHeight", {
      value: 300,
      configurable: true,
    })
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (v: number) => {
        top = v
      },
      configurable: true,
    })

    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(1))

    // Two consecutive intersections without further scrolling hit the per-scroll cap.
    scrollBottomIntoView()
    await waitFor(() => expect(observers.size).toBe(1))
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(2)

    // Observer disarms and fallback button becomes visible instead of cascading.
    await waitFor(() => expect(observers.size).toBe(0))
    const button = screen.getByRole("button", { name: "Load more apps" })
    expect(button.closest(".sr-only")).toBeNull()

    // A tiny (<16px) layout scroll event does not re-arm.
    top = 205
    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(0))

    // Scrolling further (>=16px) re-arms smooth auto-paging and hides the button again.
    top = 400
    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(1))
    expect(button.closest(".sr-only")).not.toBeNull()
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(3)
  })

  it("re-arms per-scroll automatic paging after Retry succeeds", async () => {
    const [failed, setFailed] = createSignal(false)
    const fetchNext = vi.fn()
    render(() => (
      <div
        data-testid="scroller"
        style={{ "overflow-y": "auto", height: "300px" }}
      >
        <InfiniteListSentinel
          hasMore={() => true}
          isFetching={() => false}
          isError={failed}
          fetchNext={fetchNext}
          label="apps"
          loadLabel="Load more"
          loadAriaLabel="Load more apps"
          retryAriaLabel="Retry loading apps"
          maxAutoPages={30}
          maxAutoPagesPerScroll={1}
          hideButtonWhileAuto
        />
      </div>
    ))

    const scroller = screen.getByTestId("scroller")
    Object.defineProperty(scroller, "scrollHeight", {
      value: 2000,
      configurable: true,
    })
    Object.defineProperty(scroller, "clientHeight", {
      value: 300,
      configurable: true,
    })

    fireEvent.scroll(scroller)
    await waitFor(() => expect(observers.size).toBe(1))

    // Automatic fetch reaches maxAutoPagesPerScroll=1 and fails.
    scrollBottomIntoView()
    expect(fetchNext).toHaveBeenCalledTimes(1)
    setFailed(true)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry loading apps" })
      ).toBeInTheDocument()
    )

    // Clicking Retry resets both autoPages and pagesSinceScroll so automatic
    // paging re-arms once the error clears.
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry loading apps" })
    )
    expect(fetchNext).toHaveBeenCalledTimes(2)
    setFailed(false)
    await waitFor(() => expect(observers.size).toBe(1))
  })
})
