import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ProposedActionSchema } from "@/api/automations"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  applyAutomationAction: vi.fn(),
  requestPasskeyApprovalProof: vi.fn(),
  notifyError: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "automation-user" }) }),
}))
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  applyAutomationAction: mocks.applyAutomationAction,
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

import { useResolveAutomationAction } from "./useAutomations"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function setup() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const { result } = renderHook(() => useResolveAutomationAction(), {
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

const failedAction = {
  id: "action-1",
  runId: "run-1",
  automationId: "automation-1",
  userId: "automation-user",
  toolName: "googledrive__download_file",
  status: "failed",
  result: { status: "failed" },
  createdAt: "2026-09-27T14:03:57Z",
}

describe("resolving an automation approval", () => {
  // The backend writes 'failed' (a refused approval, or an auto-apply that
  // errored); a schema without it rejected the whole run detail.
  it("accepts every status the backend stores", () => {
    for (const status of ["applying", "failed"]) {
      expect(
        ProposedActionSchema.safeParse({ ...failedAction, status }).success
      ).toBe(true)
    }
  })

  it("refetches after an error and shows copy, not the raw error", async () => {
    const error = new DittoBackendError({
      status: 503,
      message: "The approved action couldn't be run right now.",
      code: "workflow_action_not_run",
    })
    mocks.applyAutomationAction.mockResolvedValue({ err: error })
    const { result, invalidated } = setup()

    await expect(
      result.mutate({ actionId: "action-1", apply: true, runId: "run-1" })
    ).rejects.toBe(error)

    expect(mocks.notifyError).toHaveBeenCalledWith(
      error,
      expect.any(Function),
      expect.objectContaining({ operation: "Couldn't apply this action" })
    )
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(invalidated()).toEqual(
      expect.arrayContaining(['["automations"]', '["automation-run","run-1"]'])
    )
  })

  it("says so when the app refused the approved call", async () => {
    mocks.applyAutomationAction.mockResolvedValue({ ok: failedAction })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true })

    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "googledrive__download_file didn't go through",
      expect.anything()
    )
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it("runs passkey ceremony bound to actionId and retries with passkeyProof on 428 passkey_required", async () => {
    const err428 = new DittoBackendError({
      status: 428,
      message: "Approve this purchase with a passkey to continue.",
      code: "passkey_required",
    })
    mocks.applyAutomationAction
      .mockResolvedValueOnce({ err: err428 })
      .mockResolvedValueOnce({
        ok: { ...failedAction, status: "applied", result: { ok: true } },
      })
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof-auto-1" })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true })

    expect(mocks.requestPasskeyApprovalProof).toHaveBeenCalledWith("action-1")
    expect(mocks.applyAutomationAction).toHaveBeenNthCalledWith(
      2,
      "automation-user",
      "action-1",
      { passkeyProof: "proof-auto-1" }
    )
    expect(mocks.toast.success).toHaveBeenCalledWith("Action applied")
  })
})
