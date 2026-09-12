/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { featuresQueryKey, useFeature } from "@/hooks/useFeatures"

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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => (uid() ? { uid: uid(), providerData: [] } : null),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(async () => ({ features: { apps: true } })),
}))

const Probe = () => {
  const appsOn = useFeature("apps")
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
  vi.clearAllMocks()
})

describe("useFeature reactivity", () => {
  it("re-runs when successive writes carry the SAME dataUpdatedAt", async () => {
    const client = mount()
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )

    const pinned = 1_760_000_000_000
    const key = featuresQueryKey(NEW_UID)
    client.setQueryData(
      key,
      { features: { apps: false } },
      { updatedAt: pinned }
    )
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )

    // Identical timestamp, changed value. A timestamp-only subscription misses
    // this entirely.
    client.setQueryData(
      key,
      { features: { apps: true } },
      { updatedAt: pinned }
    )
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
      features: { apps: true },
    })
    client.setQueryData(featuresQueryKey(NEW_UID), {
      features: { apps: false },
    })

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
      )?.features.apps
    ).toBe(true)
  })

  it("follows an account transition to the new uid's entry", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey(OLD_UID), {
      features: { apps: true },
    })
    client.setQueryData(featuresQueryKey(NEW_UID), {
      features: { apps: false },
    })

    setUID(OLD_UID)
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
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )
  })
})
