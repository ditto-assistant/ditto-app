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

function installObserver() {
  class StubIntersectionObserver {
    constructor(private readonly callback: IntersectionObserverCallback) {
      observers.add(this.callback)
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
    installObserver()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    observers.clear()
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
})
