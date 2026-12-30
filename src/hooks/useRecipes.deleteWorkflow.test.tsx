import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { __resetDeletedRecipes, isRecipeDeleted } from "@/lib/deletedRecipes"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  deleteRecipe: vi.fn(),
  deleteAutomation: vi.fn(),
  notifyError: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success } }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  deleteRecipe: mocks.deleteRecipe,
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  deleteAutomation: mocks.deleteAutomation,
}))

import { useDeleteScheduledWorkflow } from "./useRecipes"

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

function setup() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const { result } = renderHook(() => useDeleteScheduledWorkflow(), {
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

  it("deletes a workflow with no recipe by its own id", async () => {
    const { result } = setup()
    await result.mutate({ automationId: "a1" })

    expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    expect(mocks.deleteAutomation).toHaveBeenCalledWith("workflow-user", "a1")
  })
})
