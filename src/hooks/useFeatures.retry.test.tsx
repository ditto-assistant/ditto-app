/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FEATURES_RETRY_DELAYS_MS, useFeaturesAnswer } from "./useFeatures"

/**
 * DITTO-3012: `useFeatures` caches its empty fallback map as a success when
 * the request fails. `useFeaturesAnswer` must wait on that map and re-read it
 * with a bounded backoff, never call it a current answer, and stop its timers
 * when the component goes away.
 */

const { fetchFlags } = vi.hoisted(() => ({
  fetchFlags: vi.fn<() => Promise<{ features: Record<string, boolean> }>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "retry-user", providerData: [] }),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchFlags,
}))

const offline = async (): Promise<never> => {
  throw new Error("Failed to fetch")
}
const answered = async () => ({ features: { conversational_onboarding: true } })

const Probe = () => {
  const answer = useFeaturesAnswer()
  return <div data-testid="answer">{answer()}</div>
}

const mount = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  return { client, view }
}

/** Let timers, query-core's notifications and Solid's flush all run. */
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
  await vi.advanceTimersByTimeAsync(0)
  flush()
}
const answer = () => screen.getByTestId("answer").textContent

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  fetchFlags.mockReset()
  flush()
})

describe("useFeaturesAnswer after a failed flags request", () => {
  it("waits on the empty map, re-reads it, and turns current on a real answer", async () => {
    fetchFlags.mockImplementationOnce(offline).mockImplementation(answered)
    mount()
    await advance(0)
    expect(fetchFlags).toHaveBeenCalledTimes(1)
    // The fallback's empty map is cached as a success: not an answer.
    expect(answer()).toBe("waiting")

    await advance(FEATURES_RETRY_DELAYS_MS[0] - 1)
    expect(fetchFlags).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchFlags).toHaveBeenCalledTimes(2)
    expect(answer()).toBe("current")

    // A real answer needs no more re-reads.
    await advance(60_000)
    expect(fetchFlags).toHaveBeenCalledTimes(2)
  })

  it("backs off without restarting, then reports unreadable and stops", async () => {
    fetchFlags.mockImplementation(offline)
    mount()
    await advance(0)
    expect(fetchFlags).toHaveBeenCalledTimes(1)

    const [first, second, third] = FEATURES_RETRY_DELAYS_MS
    await advance(first)
    expect(fetchFlags).toHaveBeenCalledTimes(2)
    expect(answer()).toBe("waiting")
    // A chain that restarted after the second failure would fire again
    // after `first`; the real one waits `second`.
    await advance(first)
    expect(fetchFlags).toHaveBeenCalledTimes(2)
    await advance(second - first)
    expect(fetchFlags).toHaveBeenCalledTimes(3)
    expect(answer()).toBe("waiting")
    await advance(third)
    expect(fetchFlags).toHaveBeenCalledTimes(4)
    // Every re-read failed: unreadable, and nothing is scheduled any more.
    expect(answer()).toBe("unreadable")
    await advance(10 * 60_000)
    expect(fetchFlags).toHaveBeenCalledTimes(4)
    expect(answer()).toBe("unreadable")
  })

  it("a later real answer still turns an unreadable map current", async () => {
    fetchFlags.mockImplementation(offline)
    const { client } = mount()
    await advance(0)
    for (const delay of FEATURES_RETRY_DELAYS_MS) await advance(delay)
    expect(answer()).toBe("unreadable")

    fetchFlags.mockImplementation(answered)
    await client.refetchQueries({ queryKey: ["features", "retry-user"] })
    await advance(0)
    expect(answer()).toBe("current")
  })

  it("stops re-reading when the component unmounts", async () => {
    fetchFlags.mockImplementation(offline)
    const { view } = mount()
    await advance(0)
    expect(fetchFlags).toHaveBeenCalledTimes(1)
    view.unmount()
    await advance(60_000)
    expect(fetchFlags).toHaveBeenCalledTimes(1)
  })
})
