import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { userQueryKey } from "@/hooks/useUser"

const server = vi.hoisted(() => ({ answer: undefined as unknown }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "recipe-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: "", alias: "main" }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchDittoAPIOrThrow: async () => server.answer,
}))

import { useRecipeRunDetail, useRecipeRuns } from "./useRecipes"

afterEach(cleanup)

const runs = (...list: [id: string, status: string][]) => ({
  runs: list.map(([id, status]) => ({ id, status })),
})
const run = (status: string) => ({ id: "a", status, stepRuns: [] })

async function watch(hook: () => unknown, first: unknown) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    flush()
  }
  server.answer = first
  renderHook(hook, {
    wrapper: (props: { children: unknown }) => (
      <QueryClientProvider client={client}>
        {props.children as never}
      </QueryClientProvider>
    ),
  })
  await settle()
  return {
    poll: async (answer: unknown) => {
      server.answer = answer
      await client.refetchQueries()
      await settle()
    },
    balanceRefreshes: () =>
      invalidate.mock.calls.filter(
        ([filters]) =>
          JSON.stringify(filters?.queryKey) ===
          JSON.stringify(userQueryKey("recipe-user"))
      ).length,
  }
}

describe("balance after a workflow run", () => {
  it("refreshes when the run page sees its run end", async () => {
    const w = await watch(() => useRecipeRunDetail(() => "a"), run("running"))
    expect(w.balanceRefreshes()).toBe(0)
    await w.poll(run("completed"))
    expect(w.balanceRefreshes()).toBe(1)
  })

  it("refreshes once when a run in the history ends", async () => {
    const w = await watch(
      () => useRecipeRuns(() => "r1"),
      runs(["a", "running"])
    )
    expect(w.balanceRefreshes()).toBe(0)
    await w.poll(runs(["a", "completed"]))
    expect(w.balanceRefreshes()).toBe(1)
    await w.poll(runs(["a", "completed"]))
    expect(w.balanceRefreshes()).toBe(1)
  })

  it("leaves it alone for runs that had already ended", async () => {
    const w = await watch(
      () => useRecipeRuns(() => "r1"),
      runs(["a", "completed"])
    )
    await w.poll(runs(["b", "running"], ["a", "completed"]))
    expect(w.balanceRefreshes()).toBe(0)
  })
})

// DITTO-5394: back on the workflow's page, Status still said "Not run yet".
it("reads the workflow's runs and status again when its run ends", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    flush()
  }
  // Read by the workflow's page, which is not up now.
  const reads: string[] = []
  for (const key of ["recipe-runs", "workflow-status"])
    await client.fetchQuery({
      queryKey: [key, "r1", "recipe-user"],
      queryFn: async () => reads.push(key),
    })
  reads.length = 0
  server.answer = { ...run("running"), recipeId: "r1" }
  renderHook(() => useRecipeRunDetail(() => "a"), {
    wrapper: (props: { children: unknown }) => (
      <QueryClientProvider client={client}>
        {props.children as never}
      </QueryClientProvider>
    ),
  })
  await settle()
  expect(reads).toEqual([])
  server.answer = { ...run("completed"), recipeId: "r1" }
  await client.refetchQueries({ queryKey: ["recipe-run"] })
  await settle()
  expect(reads).toEqual(["recipe-runs", "workflow-status"])
})
