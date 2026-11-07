/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import type { User } from "firebase/auth"
import { afterEach, expect, it, vi } from "vitest"
import { useAppRecommendations } from "./useAppRecommendations"
import { useRetainedQueryData } from "./useRetainedQueryData"

const mocks = vi.hoisted(() => ({
  user: (() => undefined) as () => User | undefined,
  fetch: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))
afterEach(() => {
  cleanup()
  mocks.fetch.mockReset()
})

it("is opt-in and never retains a previous account's suggestions during a new fetch", async () => {
  const [user, setUser] = createSignal({ uid: "account-a" } as User)
  const [enabled, setEnabled] = createSignal(false)
  mocks.user = user
  let resolveB!: (value: unknown) => void
  mocks.fetch.mockImplementation((url: string) =>
    url.includes("account-a")
      ? Promise.resolve({ apps: [{ slug: "notion" }], basis: "personalized" })
      : new Promise((resolve) => {
          resolveB = resolve
        })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Harness = () => {
    const query = useAppRecommendations(enabled)
    const data = useRetainedQueryData(query)
    return (
      <output>
        {data()
          ?.apps.map((app) => app.slug)
          .join(",") ?? "empty"}
      </output>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  expect(mocks.fetch).not.toHaveBeenCalled()
  setEnabled(true)
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("notion")
  )
  setUser({ uid: "account-b" } as User)
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("empty")
  )
  await waitFor(() => expect(resolveB).toBeDefined())
  expect(mocks.fetch.mock.calls.at(-1)?.[2].user.uid).toBe("account-b")
  resolveB({ apps: [{ slug: "github" }], basis: "personalized" })
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("github")
  )
  expect(
    client.getQueryData(["app-recommendations", "account-a"])
  ).toMatchObject({ apps: [{ slug: "notion" }] })
  expect(
    client.getQueryData(["app-recommendations", "account-b"])
  ).toMatchObject({ apps: [{ slug: "github" }] })
  client.clear()
})
