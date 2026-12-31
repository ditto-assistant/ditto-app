import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

// DITTO-5074: a schedule starts runs by itself, so a page that lists runs has
// to look for them even while none is going.

const server = vi.hoisted(() => ({ answer: undefined as unknown, reads: 0 }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: "", alias: "main" }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchDittoAPIOrThrow: async () => {
    server.reads++
    return server.answer
  },
}))

import { useAutomationRuns } from "./useAutomations"
import { useRecipeRuns } from "./useRecipes"

beforeEach(() => {
  vi.useFakeTimers()
  server.reads = 0
  server.answer = { runs: [{ id: "a", status: "completed" }] }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function readsAfter(hook: () => unknown, ms: number) {
  renderHook(hook, {
    wrapper: (props: { children: unknown }) => (
      <QueryClientProvider client={new QueryClient()}>
        {props.children as never}
      </QueryClientProvider>
    ),
  })
  await vi.advanceTimersByTimeAsync(100)
  flush()
  expect(server.reads).toBe(1)
  await vi.advanceTimersByTimeAsync(ms)
  return server.reads - 1
}

it("looks for new runs of a watched workflow", async () => {
  expect(
    await readsAfter(() => useRecipeRuns(() => "r1", { watch: true }), 31_000)
  ).toBe(1)
})

it("looks for new runs of a schedule", async () => {
  expect(await readsAfter(() => useAutomationRuns(() => "a1"), 31_000)).toBe(1)
})

it("still polls a run that is going every few seconds", async () => {
  server.answer = { runs: [{ id: "a", status: "running" }] }
  expect(
    await readsAfter(() => useRecipeRuns(() => "r1", { watch: true }), 9_000)
  ).toBe(2)
})

it("reads once for callers that only look back at past runs", async () => {
  expect(await readsAfter(() => useRecipeRuns(() => "r1"), 95_000)).toBe(0)
})
