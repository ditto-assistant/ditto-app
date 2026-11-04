/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, For } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  FeaturesQueryContext,
  featuresQueryKey,
  useFeature,
  useFeatures,
} from "./useFeatures"

const [uid, setUID] = createSignal<string | undefined>("first")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => (uid() ? { uid: uid(), providerData: [] } : null),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(async () => ({ features: { apps: true } })),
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
})
