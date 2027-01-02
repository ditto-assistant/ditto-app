import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AutomationSchema } from "@/api/automations"
import { RecipeSchema } from "@/api/recipes"

const mocks = vi.hoisted(() => ({
  updateRecipe: vi.fn(),
  updateAutomation: vi.fn(),
  setRecipeArchived: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  updateRecipe: mocks.updateRecipe,
  setRecipeArchived: mocks.setRecipeArchived,
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  updateAutomation: mocks.updateAutomation,
}))

import { useUpdateAutomation } from "./useAutomations"
import { useSetRecipeArchived, useUpdateRecipe } from "./useRecipes"

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const recipe = (id: string, over = {}) =>
  RecipeSchema.parse({
    id,
    userId: "u1",
    name: "Old name",
    enabled: true,
    createdAt: "2027-01-01T00:00:00Z",
    updatedAt: "2027-01-01T00:00:00Z",
    ...over,
  })
const automation = (id: string, over = {}) =>
  AutomationSchema.parse({
    id,
    userId: "u1",
    name: "Old name",
    enabled: true,
    triggerType: "cron",
    executionMode: "recipe",
    allowedTools: [],
    autoApproveTools: [],
    createdAt: "2027-01-01T00:00:00Z",
    updatedAt: "2027-01-01T00:00:00Z",
    ...over,
  })

function setup<T>(hook: () => T) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const { result } = renderHook(hook, {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  })
  return { client, result }
}

// DITTO-5381: the old name stayed up until the page had loaded again.
describe("saving a workflow", () => {
  it("shows what was saved before anything is read again", async () => {
    const { client, result } = setup(() => useUpdateRecipe())
    const other = recipe("r2")
    client.setQueryData(["recipe", "r1", "u1"], recipe("r1"))
    client.setQueryData(["recipes", "", "u1"], {
      recipes: [recipe("r1", { pendingActionsCount: 2 }), other],
    })
    mocks.updateRecipe.mockResolvedValue({
      ok: recipe("r1", { name: "New name" }),
    })

    await result.mutate({ id: "r1", spec: {} as never })

    expect(client.getQueryData(["recipe", "r1", "u1"])).toMatchObject({
      name: "New name",
    })
    // A row keeps the run state, which a save says nothing about.
    expect(client.getQueryData(["recipes", "", "u1"])).toMatchObject({
      recipes: [{ name: "New name", pendingActionsCount: 2 }, other],
    })
    // Not in the same turn: a query being read shows nothing newer.
    expect(client.getQueryState(["recipes", "", "u1"])?.isInvalidated).toBe(
      false
    )
    // Both are still read again.
    await vi.waitFor(() => {
      for (const key of [
        ["recipes", "", "u1"],
        ["recipe", "r1", "u1"],
      ])
        expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    })
  })

  it("adds nothing for a workflow no page has read", async () => {
    const { client, result } = setup(() => useUpdateRecipe())
    mocks.updateRecipe.mockResolvedValue({ ok: recipe("r1") })
    await result.mutate({ id: "r1", spec: {} as never })
    expect(client.getQueryData(["recipe", "r1", "u1"])).toBeUndefined()
  })

  it("shows the saved schedule in the lists and keeps its health", async () => {
    const { client, result } = setup(() => useUpdateAutomation())
    client.setQueryData(["automations", "", "u1"], {
      automations: [automation("a1", { attention: "paused_budget" })],
    })
    client.setQueryData(["automations", "one", "a1", "u1"], automation("a1"))
    mocks.updateAutomation.mockResolvedValue({
      ok: automation("a1", { name: "New name", cronExpr: "0 9 * * *" }),
    })

    await result.mutate({ id: "a1", spec: {} as never })

    expect(client.getQueryData(["automations", "", "u1"])).toMatchObject({
      automations: [
        { name: "New name", cronExpr: "0 9 * * *", attention: "paused_budget" },
      ],
    })
    expect(
      client.getQueryData(["automations", "one", "a1", "u1"])
    ).toMatchObject({ name: "New name" })
  })
})

// DITTO-5392: "Workflow restored" showed while the row still said "Archived".
it("shows a restored workflow as restored before the lists are read again", async () => {
  const { client, result } = setup(() => useSetRecipeArchived())
  const archivedAt = "2027-01-01T10:00:00Z"
  const list = ["recipes", "", "u1", "archived"]
  client.setQueryData(list, {
    recipes: [recipe("r1", { archivedAt }), recipe("r2", { archivedAt })],
  })
  client.setQueryData(["recipe", "r1", "u1"], recipe("r1", { archivedAt }))
  // The server leaves the field out once it is no longer archived.
  mocks.setRecipeArchived.mockResolvedValue({ ok: recipe("r1") })

  await result.mutate({ id: "r1", archived: false })

  expect(client.getQueryData(list)).toMatchObject({
    recipes: [{ archivedAt: null }, { archivedAt }],
  })
  expect(client.getQueryData(["recipe", "r1", "u1"])).toMatchObject({
    archivedAt: null,
  })
  expect(client.getQueryState(list)?.isInvalidated).toBe(false)
  await vi.waitFor(() =>
    expect(client.getQueryState(list)?.isInvalidated).toBe(true)
  )
})

// DITTO-5393: "Show archived" left out the workflow archived a moment ago.
it("adds an archived workflow to an older list that doesn't have it", async () => {
  const { client, result } = setup(() => useSetRecipeArchived())
  const archivedAt = "2027-01-02T10:00:00Z"
  const otherSpace = ["recipes", "app_x_u2", "u1", "archived"]
  client.setQueryData(["recipes", "", "u1"], { recipes: [recipe("new")] })
  client.setQueryData(["recipes", "", "u1", "archived"], {
    recipes: [recipe("old")],
  })
  client.setQueryData(otherSpace, { recipes: [recipe("other")] })
  mocks.setRecipeArchived.mockResolvedValue({
    ok: recipe("new", { archivedAt }),
  })

  await result.mutate({ id: "new", archived: true })

  expect(client.getQueryData(["recipes", "", "u1", "archived"])).toMatchObject({
    recipes: [{ id: "old" }, { id: "new", archivedAt }],
  })
  expect(client.getQueryData(otherSpace)).toMatchObject({
    recipes: [{ id: "other" }],
  })
})
