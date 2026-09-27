import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  applyRecipeAction: vi.fn(),
  notifyError: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock("sonner-solid", () => ({ toast: mocks.toast }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  applyRecipeAction: mocks.applyRecipeAction,
}))

import { useResolveRecipeAction } from "./useRecipes"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function setup() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const { result } = renderHook(() => useResolveRecipeAction(), {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  })
  const invalidated = () =>
    invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey))
  return { result, invalidated }
}

const action = {
  id: "action-1",
  stepRunId: "step-run-1",
  recipeRunId: "run-1",
  userId: "workflow-user",
  toolName: "googledrive__download_file",
  summary: "",
  createdAt: "2026-09-27T14:03:57Z",
}

describe("resolving a workflow approval", () => {
  // Prod, 2026-09-27: every Apply answered 500 and the cards never left the
  // screen, because only a success refetched the approvals.
  it("refetches the approvals after an error and shows copy, not the raw error", async () => {
    const error = new DittoBackendError({
      status: 503,
      message: "The approved action couldn't be run right now.",
      code: "workflow_action_not_run",
    })
    mocks.applyRecipeAction.mockResolvedValue({ err: error })
    const { result, invalidated } = setup()

    await expect(
      result.mutateAsync({ actionId: "action-1", apply: true, runId: "run-1" })
    ).rejects.toBe(error)

    expect(mocks.notifyError).toHaveBeenCalledWith(
      error,
      expect.any(Function),
      expect.objectContaining({ operation: "Couldn't apply this action" })
    )
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(invalidated()).toEqual(
      expect.arrayContaining([
        '["recipe-pending-actions"]',
        '["recipe-run","run-1"]',
      ])
    )
  })

  it("says so when the app refused the approved call, instead of 'applied'", async () => {
    mocks.applyRecipeAction.mockResolvedValue({
      ok: { ...action, status: "failed", result: { status: "failed" } },
    })
    const { result, invalidated } = setup()

    await result.mutateAsync({
      actionId: "action-1",
      apply: true,
      always: true,
      runId: "run-1",
    })

    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "googledrive__download_file didn't go through",
      expect.objectContaining({
        description: expect.stringContaining("won't ask again"),
      })
    )
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(invalidated()).toContain('["recipe-pending-actions"]')
  })

  it("confirms a real application", async () => {
    mocks.applyRecipeAction.mockResolvedValue({
      ok: { ...action, status: "applied", result: { ok: true } },
    })
    const { result } = setup()

    await result.mutateAsync({ actionId: "action-1", apply: true })

    expect(mocks.toast.success).toHaveBeenCalledWith("Action applied")
    expect(mocks.toast.warning).not.toHaveBeenCalled()
  })
})
