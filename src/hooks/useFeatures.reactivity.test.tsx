/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useFeature } from "@/hooks/useFeatures"
import { visibleSettingsNavItems } from "@/components/modals/Settings/settingsNav"
import type { FeaturesResponse } from "@/api/features"

/**
 * Reactivity guards for the non-registering flag read.
 *
 * Both cases below are ones a timestamp-only design gets WRONG, which is what
 * makes them worth having: each fails if `readFeatureFlag` subscribes solely to
 * `dataUpdatedAt` instead of to the data node.
 */

const uid = "features-user"
const key = ["features", uid] as const

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid, providerData: [] }),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(async () => ({ features: { apps: true } })),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("readFeatureFlag reactivity", () => {
  it("re-runs when successive updates carry the SAME dataUpdatedAt", async () => {
    // `dataUpdatedAt` is Date.now() on success, so two updates inside one
    // millisecond share a timestamp — and setQueryData takes an explicit
    // `updatedAt` that can repeat outright. Pinning it here reproduces that
    // deterministically rather than racing the clock.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const Probe = () => {
      const appsOn = useFeature("apps")
      return <div data-testid="flag">{String(appsOn())}</div>
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )

    const pinned = 1_760_000_000_000
    client.setQueryData(
      key,
      { features: { apps: false } },
      { updatedAt: pinned }
    )
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("false")
    )

    // The discriminating step: identical timestamp, changed value.
    client.setQueryData(
      key,
      { features: { apps: true } },
      { updatedAt: pinned }
    )
    await waitFor(() =>
      expect(screen.getByTestId("flag").textContent).toBe("true")
    )
  })

  it("reacts for a default-featureOn caller when dataUpdatedAt changes", () => {
    // `readFeatureFlag` reads `.data` UNTRACKED, because a tracked read arms
    // Solid's registering computed permanently. So for a caller using the
    // default `featureOn`, `dataUpdatedAt` is the dependency — which is why the
    // field is required rather than optional. This guards against someone
    // dropping that read and leaving such callers permanently stale.
    const [data, setData] = createSignal<FeaturesResponse | undefined>({
      features: {},
    })
    const [stamp, setStamp] = createSignal(1)
    const state = {
      get data() {
        return data()
      },
      isLoading: false,
      isPending: false,
      get dataUpdatedAt() {
        return stamp()
      },
    }

    const hasCompanies = createMemo(() =>
      visibleSettingsNavItems(state).some((item) => item.id === "companies")
    )

    expect(hasCompanies()).toBe(false)
    setData({ features: { companies: true } })
    setStamp(2)
    expect(hasCompanies()).toBe(true)
  })
})
