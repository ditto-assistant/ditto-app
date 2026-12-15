import { FeatureSessionProvider } from "./FeatureSessionProvider"
import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, createSignal, For } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  featuresQueryKey,
  useFeature,
  useFeatureFlags,
  useCachedFeature,
  useFeaturesAnswer,
} from "@/hooks/useFeatures"

/**
 * Guards for `useFeature`'s two non-obvious obligations:
 *
 *  1. it must react to EVERY cache write, not only to ones that move
 *     `dataUpdatedAt` — that field is `Date.now()` on success, so writes inside
 *     one millisecond share a value, and `setQueryData` takes an explicit
 *     `updatedAt` that can repeat outright;
 *  2. it must read the CURRENT user's entry. A prefix lookup over
 *     `["features"]` matches every uid and returns cache insertion order, so
 *     with a previous account's entry inserted first it would report that
 *     account's flags as the current user's.
 */

const OLD_UID = "user-old"
const NEW_UID = "user-new"

const [uid, setUID] = createSignal<string | undefined>(NEW_UID)
const { fetchFlags } = vi.hoisted(() => ({
  fetchFlags: vi.fn(async () => ({ features: { example_flag: true } })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => (uid() ? { uid: uid(), providerData: [] } : null),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchFlags,
}))

const Probe = () => {
  const appsOn = useFeature("example_flag")
  return <div data-testid="flag">{String(appsOn())}</div>
}

const mount = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  return client
}

afterEach(() => {
  cleanup()
  setUID(NEW_UID)
  flush()
  vi.clearAllMocks()
})

describe("useFeature reactivity", () => {
  it("fails closed during a reset and restores the flag after refetch", async () => {
    const client = mount()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    fetchFlags.mockImplementationOnce(async () => {
      await pending
      return { features: { example_flag: true } }
    })
    const reset = client.resetQueries({ queryKey: featuresQueryKey(NEW_UID) })
    try {
      await waitFor(() =>
        expect(screen.getByTestId("flag").textContent).toBe("false")
      )
    } finally {
      release()
      await reset
    }
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )
  })

  it("does not remount feature-consuming cards when observers or unchanged flags update", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const key = featuresQueryKey(NEW_UID)
    client.setQueryData(key, {
      features: { example_flag: true, other_flag: false },
    })
    flush()
    let mounts = 0
    let listBuilds = 0
    let fuseTrips = 0
    const cache = client.getQueryCache()
    const notify = cache.notify.bind(cache)
    // Keep the unfixed test bounded: its observer events otherwise continually
    // recreate the card until the test process exhausts memory.
    const notifySpy = vi.spyOn(cache, "notify").mockImplementation((event) => {
      if (mounts >= 40 && event.type.startsWith("observer")) {
        fuseTrips++
        return
      }
      notify(event)
    })
    const Card = () => {
      mounts++
      const multiHarness = useFeature("other_flag")
      return <div data-testid="card-flag">{String(multiHarness())}</div>
    }
    const Feed = () => {
      const apps = useFeature("example_flag")
      // MessagePartsRenderer likewise builds fresh list-item objects from a
      // flag accessor, then mounts cards that have their own feature hooks.
      const items = createMemo(() => {
        listBuilds++
        return apps() ? [{ id: "job-card" }] : []
      })
      return <For each={items()}>{() => <Card />}</For>
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))
    try {
      await waitFor(() =>
        expect(screen.getByTestId("card-flag").textContent).toBe("false")
      )
      expect({ mounts, listBuilds, fuseTrips }).toEqual({
        mounts: 1,
        listBuilds: 1,
        fuseTrips: 0,
      })

      // A real write must update the card's flag without invalidating the
      // parent's unchanged flag and remounting the card.
      client.setQueryData(key, {
        features: { example_flag: true, other_flag: true },
      })
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("card-flag").textContent).toBe("true")
      )
      expect({ mounts, listBuilds, fuseTrips }).toEqual({
        mounts: 1,
        listBuilds: 1,
        fuseTrips: 0,
      })

      client.setQueryData(key, { features: { example_flag: false } })
      flush()
      await waitFor(() => expect(screen.queryByTestId("card-flag")).toBeNull())
    } finally {
      view.unmount()
      notifySpy.mockRestore()
      client.clear()
    }
  })

  it("re-runs when successive writes carry the SAME dataUpdatedAt", async () => {
    const client = mount()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )

    const pinned = 1_760_000_000_000
    const key = featuresQueryKey(NEW_UID)
    client.setQueryData(
      key,
      { features: { example_flag: false } },
      { updatedAt: pinned }
    )
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )

    // Identical timestamp, changed value. A timestamp-only subscription misses
    // this entirely.
    client.setQueryData(
      key,
      { features: { example_flag: true } },
      { updatedAt: pinned }
    )
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )
  })
})

describe("useFeature account scoping", () => {
  it("reads the current uid's entry, not the first ['features'] match", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    // The PREVIOUS account's entry goes in FIRST, so it is the one a prefix
    // lookup would return, and it carries the OPPOSITE flag value.
    client.setQueryData(featuresQueryKey(OLD_UID), {
      features: { example_flag: true },
    })
    flush()
    client.setQueryData(featuresQueryKey(NEW_UID), {
      features: { example_flag: false },
    })
    flush()

    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    // `false` is the current user's value; `true` would mean the stale entry
    // was credited to this account.
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )

    // Sanity: the decoy really is present and really does disagree, so the
    // assertion above could have failed.
    expect(
      client.getQueryData<{ features: Record<string, boolean> }>(
        featuresQueryKey(OLD_UID)
      )?.features.example_flag
    ).toBe(true)
  })

  it("follows an account transition to the new uid's entry", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey(OLD_UID), {
      features: { example_flag: true },
    })
    flush()
    client.setQueryData(featuresQueryKey(NEW_UID), {
      features: { example_flag: false },
    })
    flush()

    setUID(OLD_UID)
    flush()
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )

    // Switch accounts: the accessor must re-key, not keep serving the old map.
    setUID(NEW_UID)
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )
  })
})

it("keeps one feature query observer across a long conversation", async () => {
  const client = new QueryClient()
  const Row = () => {
    const [flag, missing] = useFeatureFlags(["example_flag", "missing"])
    const cached = useCachedFeature("example_flag")
    const answer = useFeaturesAnswer()
    return (
      <span>
        {String(flag() && cached() && !missing() && answer() === "current")}
      </span>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <FeatureSessionProvider>
        <For each={Array.from({ length: 120 }, (_, i) => i)}>
          {() => <Row />}
        </For>
      </FeatureSessionProvider>
    </QueryClientProvider>
  ))
  await waitFor(() =>
    expect(view.container.textContent).toBe("true".repeat(120))
  )
  expect(
    client
      .getQueryCache()
      .find({ queryKey: featuresQueryKey(NEW_UID) })
      ?.getObserversCount()
  ).toBe(1)
  expect(fetchFlags).toHaveBeenCalledTimes(1)
})

it("renders cached flags during revalidation without treating them as a fresh decision", async () => {
  const client = new QueryClient()
  client.setQueryData(
    featuresQueryKey(NEW_UID),
    { features: { example_flag: true } },
    { updatedAt: Date.now() - 5000 }
  )
  let reject!: (error: Error) => void
  fetchFlags.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail
      })
  )
  const Consumer = () => {
    const enabled = useFeature("example_flag")
    const answer = useFeaturesAnswer()
    return (
      <span>
        {String(enabled())}/{answer()}
      </span>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <FeatureSessionProvider>
        <Consumer />
      </FeatureSessionProvider>
    </QueryClientProvider>
  ))
  await waitFor(() => expect(fetchFlags).toHaveBeenCalledTimes(1))
  expect(view.container.textContent).toBe("true/waiting")
  reject(new Error("offline"))
  await waitFor(() =>
    expect(client.getQueryState(featuresQueryKey(NEW_UID))?.status).toBe(
      "error"
    )
  )
  expect(view.container.textContent).toBe("true/waiting")
  fetchFlags.mockResolvedValueOnce({ features: { example_flag: false } })
  await client.refetchQueries({ queryKey: featuresQueryKey(NEW_UID) })
  await waitFor(() => expect(view.container.textContent).toBe("false/current"))
  setUID(OLD_UID)
  flush()
  await waitFor(() => expect(view.container.textContent).toBe("true/current"))
  expect(fetchFlags).toHaveBeenCalledTimes(3)
})
