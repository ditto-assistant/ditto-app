import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { __resetDeletedRecipes, isRecipeDeleted } from "@/lib/deletedRecipes"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  deleteRecipe: vi.fn(),
  deleteAutomation: vi.fn(),
  getRecipe: vi.fn(),
  runRecipeNow: vi.fn(),
  setRecipeArchived: vi.fn(),
  error: vi.fn(),
  notifyError: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  deleteRecipe: mocks.deleteRecipe,
  getRecipe: mocks.getRecipe,
  runRecipeNow: mocks.runRecipeNow,
  setRecipeArchived: mocks.setRecipeArchived,
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  deleteAutomation: mocks.deleteAutomation,
}))

import { useDeleteAutomation } from "./useAutomations"
import {
  useDeleteRecipe,
  useDeleteScheduledWorkflow,
  useRunRecipeNow,
  useSetRecipeArchived,
} from "./useRecipes"

const failed = (status: number) => ({
  err: new DittoBackendError({ status, message: "no", code: "x" }),
})

beforeEach(() => {
  mocks.deleteRecipe.mockResolvedValue({ ok: { deleted: true } })
  mocks.deleteAutomation.mockResolvedValue({ ok: { deleted: true } })
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  __resetDeletedRecipes()
})

function setup<T = ReturnType<typeof useDeleteScheduledWorkflow>>(
  hook: () => T = useDeleteScheduledWorkflow as () => T
) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const { result } = renderHook(() => hook(), {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  })
  const invalidated = () =>
    invalidate.mock.calls.map((call) => call[0]?.queryKey?.[0])
  return { result, invalidated }
}

describe("deleting a scheduled workflow", () => {
  // DITTO-4897: only the schedule went, and the workflow stayed in the list.
  it("deletes the workflow, which takes its schedule with it", async () => {
    const { result, invalidated } = setup()
    await result.mutate({ automationId: "a1", recipeId: "r1" })

    expect(mocks.deleteRecipe).toHaveBeenCalledWith("workflow-user", "r1")
    expect(mocks.deleteAutomation).not.toHaveBeenCalled()
    expect(mocks.success).toHaveBeenCalledWith("Workflow deleted")
    expect(isRecipeDeleted("workflow-user", "r1")).toBe(true)
    expect(invalidated()).toEqual(
      expect.arrayContaining(["recipes", "automations"])
    )
  })

  it("removes the schedule left behind by a workflow that is already gone", async () => {
    mocks.deleteRecipe.mockResolvedValue(failed(404))
    const { result } = setup()
    await result.mutate({ automationId: "a1", recipeId: "r1" })

    expect(mocks.deleteAutomation).toHaveBeenCalledWith("workflow-user", "a1")
    expect(mocks.success).toHaveBeenCalledWith("Workflow deleted")
  })

  it("touches nothing else and reports it when the delete fails", async () => {
    mocks.deleteRecipe.mockResolvedValue(failed(503))
    const { result } = setup()
    await expect(
      result.mutate({ automationId: "a1", recipeId: "r1" })
    ).rejects.toBeInstanceOf(DittoBackendError)

    expect(mocks.deleteAutomation).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.notifyError).toHaveBeenCalledOnce()
  })

  // DITTO-5435: the question stayed open and asked to try again.
  it("counts one deleted elsewhere, with its schedule, as deleted", async () => {
    mocks.deleteRecipe.mockResolvedValue(failed(404))
    mocks.deleteAutomation.mockResolvedValue(failed(404))
    const { result, invalidated } = setup()
    await result.mutate({ automationId: "a1", recipeId: "r1" })

    expect(mocks.success).toHaveBeenCalledWith("Workflow deleted")
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(isRecipeDeleted("workflow-user", "r1")).toBe(true)
    expect(invalidated()).toContain("recipes")
  })

  it("counts an unscheduled one deleted elsewhere as deleted", async () => {
    mocks.deleteRecipe.mockResolvedValue(failed(404))
    const { result, invalidated } = setup(() => useDeleteRecipe())
    await result.mutate("r1")

    expect(mocks.success).toHaveBeenCalledWith("Workflow deleted")
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(isRecipeDeleted("workflow-user", "r1")).toBe(true)
    expect(invalidated()).toContain("recipes")

    mocks.deleteRecipe.mockResolvedValue(failed(403))
    await expect(result.mutate("r2")).rejects.toBeInstanceOf(DittoBackendError)
    expect(mocks.notifyError).toHaveBeenCalledOnce()
  })

  it("counts a schedule removed elsewhere as removed", async () => {
    mocks.deleteAutomation.mockResolvedValue(failed(404))
    const { result, invalidated } = setup(() => useDeleteAutomation())
    await result.mutate("a1")

    expect(mocks.success).toHaveBeenCalledWith("Schedule removed")
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(invalidated()).toContain("automations")
  })

  it("deletes a workflow with no recipe by its own id", async () => {
    const { result } = setup()
    await result.mutate({ automationId: "a1" })

    expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    expect(mocks.deleteAutomation).toHaveBeenCalledWith("workflow-user", "a1")
  })
})

// DITTO-5446: the page kept "Healthy" and all its buttons.
describe("acting on a workflow that was deleted elsewhere", () => {
  const gone = "This workflow was deleted, or it isn't in this account."
  const run = { id: "r1", kgId: "" }
  beforeEach(() => {
    mocks.runRecipeNow.mockResolvedValue(failed(404))
    mocks.setRecipeArchived.mockResolvedValue(failed(404))
    mocks.getRecipe.mockResolvedValue(failed(404))
  })

  it("says so and reads everything that shows it again", async () => {
    const { result, invalidated } = setup(() => useRunRecipeNow())
    await expect(result.mutate(run)).rejects.toBeInstanceOf(DittoBackendError)
    expect(mocks.error).toHaveBeenCalledWith(gone)
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(isRecipeDeleted("workflow-user", "r1")).toBe(true)
    await vi.waitFor(() =>
      expect(invalidated()).toEqual(
        expect.arrayContaining(["recipe", "recipes", "automations"])
      )
    )
  })

  it("leaves the words to the workflow's own page", async () => {
    const { result, invalidated } = setup(() =>
      useSetRecipeArchived({ quietGone: true })
    )
    await expect(
      result.mutate({ id: "r1", archived: true })
    ).rejects.toBeInstanceOf(DittoBackendError)
    expect(mocks.error).not.toHaveBeenCalled()
    expect(mocks.notifyError).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(invalidated()).toContain("recipe"))
  })

  it("reports a 404 for a workflow that is still there as a failure", async () => {
    mocks.getRecipe.mockResolvedValue({ ok: { id: "r1" } })
    const { result } = setup(() => useRunRecipeNow({ quietGone: true }))
    await expect(result.mutate(run)).rejects.toBeInstanceOf(DittoBackendError)
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    expect(isRecipeDeleted("workflow-user", "r1")).toBe(false)
  })
})
