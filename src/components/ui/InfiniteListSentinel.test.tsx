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

    await waitFor(() => expect(observers.size).toBe(1))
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

    await waitFor(() => expect(observers.size).toBe(1))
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

    const button = screen.getByRole("button", { name: "Load older chats" })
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

    // A failed lane must never be armed: otherwise sitting at the bottom of
    // the list spins requests against a server that just failed.
    expect(observers.size).toBe(0)
    scrollBottomIntoView()
    expect(fetchNext).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Retry loading chats" })
    )
    expect(fetchNext).toHaveBeenCalledOnce()
  })
})
