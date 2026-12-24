import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ProposedActionSchema } from "@/api/automations"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  applyAutomationAction: vi.fn(),
  fetchDittoAPI: vi.fn(),
  authenticateBrowserPasskey: vi.fn(),
  isNativePlatform: vi.fn(() => false),
  notifyError: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "automation-user" }) }),
}))
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))
vi.mock("@/lib/errors", () => ({
  notifyError: mocks.notifyError,
  toUserFacingError: (e: unknown) => ({
    message: e instanceof Error ? e.message : "Something went wrong.",
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: mocks.isNativePlatform,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: mocks.fetchDittoAPI,
}))
vi.mock("@/lib/webauthn", () => ({
  authenticateBrowserPasskey: mocks.authenticateBrowserPasskey,
  createBrowserPasskey: vi.fn(),
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  applyAutomationAction: mocks.applyAutomationAction,
}))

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

  it("runs production passkey retry helper bound to actionId and retries with passkeyProof on 428 passkey_required", async () => {
    mocks.isNativePlatform.mockReturnValue(false)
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
    mocks.fetchDittoAPI
      .mockResolvedValueOnce({
        ok: { challengeId: "chal-2", publicKey: { challenge: "xyz" } },
      })
      .mockResolvedValueOnce({
        ok: { verified: true, approvalProof: "proof-auto-1" },
      })
    mocks.authenticateBrowserPasskey.mockResolvedValue({
      credentialId: "cred-2",
      clientDataJSON: "cdj",
      authenticatorData: "ad",
      signature: "sig",
    })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true })

    expect(mocks.fetchDittoAPI).toHaveBeenNthCalledWith(
      1,
      "/api/v5/passkeys/authenticate/options",
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: { purpose: "approve_purchase", targetId: "action-1" },
      })
    )
    expect(mocks.applyAutomationAction).toHaveBeenNthCalledWith(
      2,
      "automation-user",
      "action-1",
      { passkeyProof: "proof-auto-1" }
    )
    expect(mocks.toast.success).toHaveBeenCalledWith("Action applied")
  })

  it("shows localized native guidance toast without calling notifyError on Capacitor native mobile", async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    const err428 = new DittoBackendError({
      status: 428,
      message: "Approve this purchase with a passkey to continue.",
      code: "passkey_required",
    })
    mocks.applyAutomationAction.mockResolvedValueOnce({ err: err428 })
    const { result } = setup()

    await expect(
      result.mutate({ actionId: "action-1", apply: true })
    ).rejects.toThrow()

    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Passkeys can't be used here. Approve or manage passkeys on heyditto.ai or in Ditto Desktop."
    )
    expect(mocks.notifyError).not.toHaveBeenCalled()
    mocks.isNativePlatform.mockReturnValue(false)
  })
})
