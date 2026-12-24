/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FeatureSessionProvider } from "./FeatureSessionProvider"
import { useMemoryFacts } from "./useMemoryFacts"
import { FEATURES_RETRY_DELAYS_MS, useFeaturesAnswer } from "./useFeatures"

/**
 * DITTO-3012: retry failed reads with bounded backoff. A failed read must
 * never count as an answer, and unmounting must cancel pending retries.
 */

const { fetchFlags } = vi.hoisted(() => ({
  fetchFlags:
    vi.fn<
      (
        url: string,
        schema: unknown,
        options?: { user?: { uid?: string } }
      ) => Promise<{ features: Record<string, boolean> }>
    >(),
}))

const ACCOUNT = "retry-user"
const OTHER = "other-user"
const [uid, setUid] = createSignal(ACCOUNT)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: uid(), providerData: [] }),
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
const callsFor = (account: string) =>
  fetchFlags.mock.calls.filter(
    ([, , options]) => options?.user?.uid === account
  ).length

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  fetchFlags.mockReset()
  setUid(ACCOUNT)
  flush()
})

describe("useFeaturesAnswer after a failed flags request", () => {
  it("retries a failed read and turns current on a real answer", async () => {
    fetchFlags.mockImplementationOnce(offline).mockImplementation(answered)
    mount()
    await advance(0)
    expect(fetchFlags).toHaveBeenCalledTimes(1)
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
    await client.refetchQueries({ queryKey: ["features", ACCOUNT] })
    await advance(0)
    expect(answer()).toBe("current")
  })

  it("keeps one budget per account across account switches", async () => {
    // This account's request keeps failing. The other one fails once, so
    // it spends a re-read of its own, and then answers.
    let otherFailures = 1
    fetchFlags.mockImplementation(async (_url, _schema, options) => {
      if (options?.user?.uid !== OTHER) return offline()
      if (otherFailures-- > 0) return offline()
      return answered()
    })
    mount()
    await advance(0)
    for (const delay of FEATURES_RETRY_DELAYS_MS) await advance(delay)
    expect(answer()).toBe("unreadable")
    expect(callsFor(ACCOUNT)).toBe(1 + FEATURES_RETRY_DELAYS_MS.length)

    setUid(OTHER)
    flush()
    await advance(0)
    expect(answer()).toBe("waiting")
    await advance(FEATURES_RETRY_DELAYS_MS[0])
    expect(answer()).toBe("current")
    expect(callsFor(OTHER)).toBe(2)

    // Back to the first account once its entry is stale: the observer
    // refetches it on the switch, and that fails too. Its re-reads are spent,
    // so it is unreadable at once and nothing else is scheduled for it.
    await advance(60_000)
    setUid(ACCOUNT)
    flush()
    await advance(0)
    expect(answer()).toBe("unreadable")
    const afterReturn = callsFor(ACCOUNT)
    await advance(10 * 60_000)
    expect(callsFor(ACCOUNT)).toBe(afterReturn)
    expect(answer()).toBe("unreadable")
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

it("keeps About you loading until the shared feature retries are exhausted", async () => {
  fetchFlags.mockImplementation(offline)
  const client = new QueryClient()
  const Facts = () => {
    const facts = useMemoryFacts()
    return (
      <span>
        {facts.failed() ? "failed" : facts.loading() ? "loading" : "ready"}
      </span>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <FeatureSessionProvider>
        <Facts />
      </FeatureSessionProvider>
    </QueryClientProvider>
  ))
  await advance(0)
  expect(view.container.textContent).toBe("loading")
  for (const delay of FEATURES_RETRY_DELAYS_MS) await advance(delay)
  expect(view.container.textContent).toBe("failed")
  expect(fetchFlags).toHaveBeenCalledTimes(4)
})
