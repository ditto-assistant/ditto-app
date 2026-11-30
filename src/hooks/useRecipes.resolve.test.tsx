import { flush } from "solid-js"
import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  applyRecipeAction: vi.fn(),
  requestPasskeyApprovalProof: vi.fn(),
  notifyError: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
}))
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  applyRecipeAction: mocks.applyRecipeAction,
}))
vi.mock("@/api/passkeys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passkeys")>()
  return {
    ...actual,
    requestPasskeyApprovalProof: mocks.requestPasskeyApprovalProof,
    resolveApprovalWithPasskeyRetry: async <T,>(
      targetId: string,
      invoke: (
        passkeyProof?: string
      ) => Promise<import("@/types/common").Result<T>>,
      onPasskeyRetry?: () => void
    ) => {
      const first = await invoke()
      if (!first.err || !actual.isPasskeyApprovalRetryableError(first.err)) {
        return first
      }
      const proof = await mocks.requestPasskeyApprovalProof(targetId)
      if (proof.err || !proof.ok) return { err: proof.err ?? first.err }
      onPasskeyRetry?.()
      return invoke(proof.ok)
    },
  }
})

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
      result.mutate({ actionId: "action-1", apply: true, runId: "run-1" })
    ).rejects.toBe(error)

    flush()
    expect(mocks.notifyError).toHaveBeenCalledWith(
      error,
      expect.any(Function),
      expect.objectContaining({ operation: "Couldn't apply this action" })
    )
    flush()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    flush()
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

    await result.mutate({
      actionId: "action-1",
      apply: true,
      always: true,
      runId: "run-1",
    })

    flush()
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "googledrive__download_file didn't go through",
      expect.objectContaining({
        description: expect.stringContaining("won't ask again"),
      })
    )
    flush()
    expect(mocks.toast.success).not.toHaveBeenCalled()
    flush()
    expect(invalidated()).toContain('["recipe-pending-actions"]')
  })

  it("confirms a real application", async () => {
    mocks.applyRecipeAction.mockResolvedValue({
      ok: { ...action, status: "applied", result: { ok: true } },
    })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true })

    flush()
    expect(mocks.toast.success).toHaveBeenCalledWith("Action applied")
    flush()
    expect(mocks.toast.warning).not.toHaveBeenCalled()
  })

  it("runs passkey ceremony bound to actionId and retries as plain approve on passkey_required / passkey_always_not_allowed", async () => {
    const err400 = new DittoBackendError({
      status: 400,
      message: "Purchases cannot be permanently pre-approved.",
      code: "passkey_always_not_allowed",
    })
    mocks.applyRecipeAction
      .mockResolvedValueOnce({ err: err400 })
      .mockResolvedValueOnce({
        ok: { ...action, status: "applied", result: { ok: true } },
      })
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof-rcp-1" })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true, always: true })

    flush()
    expect(mocks.requestPasskeyApprovalProof).toHaveBeenCalledWith("action-1")
    expect(mocks.applyRecipeAction).toHaveBeenNthCalledWith(
      2,
      "workflow-user",
      "action-1",
      { always: false, passkeyProof: "proof-rcp-1" }
    )
    expect(mocks.toast.success).toHaveBeenCalledWith("Action applied")
  })
})
