/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, For, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  FeaturesQueryContext,
  featuresQueryKey,
  useFeature,
  useFeatures,
} from "./useFeatures"

const [uid, setUID] = createSignal<string | undefined>("first")
const { fetchFlags } = vi.hoisted(() => ({
  fetchFlags: vi.fn(async () => ({ features: { apps: true } })),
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

afterEach(() => {
  cleanup()
  setUID("first")
  flush()
})

describe("shared feature query observer", () => {
  it("shares one observer while every card tracks flag writes and account changes", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey("first"), { features: { apps: true } })
    client.setQueryData(featuresQueryKey("second"), {
      features: { apps: false },
    })

    const Card = () => {
      const apps = useFeature("apps")
      return <span data-testid="flag">{String(apps())}</span>
    }
    const Feed = () => {
      const query = useFeatures()
      return (
        <FeaturesQueryContext value={query}>
          <For each={Array.from({ length: 10 }, (_, index) => index)}>
            {() => <Card />}
          </For>
        </FeaturesQueryContext>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(
        screen.getAllByTestId("flag").map((node) => node.textContent)
      ).toEqual(Array(10).fill("true"))
    )
    expect(
      client
        .getQueryCache()
        .find({ queryKey: featuresQueryKey("first"), exact: true })
        ?.getObserversCount()
    ).toBe(1)

    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    fetchFlags.mockImplementationOnce(async () => {
      await pending
      return { features: { apps: true } }
    })
    const reset = client.resetQueries({ queryKey: featuresQueryKey("first") })
    try {
      await waitFor(() =>
        expect(
          screen
            .getAllByTestId("flag")
            .every((node) => node.textContent === "false")
        ).toBe(true)
      )
    } finally {
      release()
      await reset
    }
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "true")
      ).toBe(true)
    )

    client.setQueryData(
      featuresQueryKey("first"),
      { features: { apps: false } },
      { updatedAt: 42 }
    )
    flush()
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "false")
      ).toBe(true)
    )
    client.setQueryData(
      featuresQueryKey("first"),
      { features: { apps: true } },
      { updatedAt: 42 }
    )
    flush()
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "true")
      ).toBe(true)
    )
    setUID("second")
    flush()
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "false")
      ).toBe(true)
    )
    expect(
      client
        .getQueryCache()
        .find({ queryKey: featuresQueryKey("second"), exact: true })
        ?.getObserversCount()
    ).toBe(1)

    client.setQueryData(featuresQueryKey("second"), {
      features: { apps: true },
    })
    flush()
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "true")
      ).toBe(true)
    )
    setUID(undefined)
    flush()
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("flag")
          .every((node) => node.textContent === "false")
      ).toBe(true)
    )
  })

  it("refreshes stale flags when a later card mounts", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey("first"), { features: { apps: true } })
    const [show, setShow] = createSignal(false)
    const Card = () => {
      const apps = useFeature("apps")
      return <span data-testid="late-flag">{String(apps())}</span>
    }
    const Feed = () => {
      const query = useFeatures()
      return (
        <FeaturesQueryContext value={query}>
          <Show when={show()}>
            <For each={Array.from({ length: 10 }, (_, i) => i)}>
              {() => <Card />}
            </For>
          </Show>
        </FeaturesQueryContext>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(
        client
          .getQueryCache()
          .find({ queryKey: featuresQueryKey("first"), exact: true })
          ?.getObserversCount()
      ).toBe(1)
    )
    fetchFlags.mockClear()
    client.setQueryData(
      featuresQueryKey("first"),
      { features: { apps: true } },
      { updatedAt: Date.now() - 31_000 }
    )
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    fetchFlags.mockImplementationOnce(async () => {
      await pending
      return { features: { apps: false } }
    })
    setShow(true)
    flush()
    try {
      await waitFor(() => expect(fetchFlags).toHaveBeenCalledTimes(1))
      expect(screen.getAllByTestId("late-flag")).toHaveLength(10)
      expect(
        client
          .getQueryCache()
          .find({ queryKey: featuresQueryKey("first"), exact: true })
          ?.getObserversCount()
      ).toBe(1)
    } finally {
      finish()
    }
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("late-flag")
          .every((node) => node.textContent === "false")
      ).toBe(true)
    )
  })
})
