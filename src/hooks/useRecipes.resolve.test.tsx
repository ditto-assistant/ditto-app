import { flush } from "solid-js"
import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  applyRecipeAction: vi.fn(),
  fetchDittoAPI: vi.fn(),
  authenticateBrowserPasskey: vi.fn(),
  isNativePlatform: vi.fn(() => false),
  notifyError: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "workflow-user" }) }),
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
  return { result, invalidated, client }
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

  it("runs production passkey retry helper bound to actionId and downgrades always toast on passkey_always_not_allowed", async () => {
    mocks.isNativePlatform.mockReturnValue(false)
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
    mocks.fetchDittoAPI
      .mockResolvedValueOnce({
        ok: { challengeId: "chal-1", publicKey: { challenge: "abc" } },
      })
      .mockResolvedValueOnce({
        ok: { verified: true, approvalProof: "proof-rcp-1" },
      })
    mocks.authenticateBrowserPasskey.mockResolvedValue({
      credentialId: "cred-1",
      clientDataJSON: "cdj",
      authenticatorData: "ad",
      signature: "sig",
    })
    const { result } = setup()

    await result.mutate({ actionId: "action-1", apply: true, always: true })

    flush()
    expect(mocks.fetchDittoAPI).toHaveBeenNthCalledWith(
      1,
      "/api/v5/passkeys/authenticate/options",
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: { purpose: "approve_purchase", targetId: "action-1" },
      })
    )
    expect(mocks.applyRecipeAction).toHaveBeenNthCalledWith(
      2,
      "workflow-user",
      "action-1",
      { always: false, passkeyProof: "proof-rcp-1" }
    )
    expect(mocks.toast.success).toHaveBeenCalledWith(
      "Approved once with passkey — purchases always require verification."
    )
  })

  it("shows localized native guidance toast without calling notifyError on Capacitor native mobile", async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    const err428 = new DittoBackendError({
      status: 428,
      message: "Approve this purchase with a passkey to continue.",
      code: "passkey_required",
    })
    mocks.applyRecipeAction.mockResolvedValueOnce({ err: err428 })
    const { result } = setup()

    await expect(
      result.mutate({ actionId: "action-1", apply: true })
    ).rejects.toThrow()

    flush()
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Passkeys can't be used here. Approve or manage passkeys on heyditto.ai or in Ditto Desktop."
    )
    expect(mocks.notifyError).not.toHaveBeenCalled()
    mocks.isNativePlatform.mockReturnValue(false)
  })

  it("immediately updates cached run and pending inbox on Always allow so the UI transitions before refetch completes", async () => {
    mocks.applyRecipeAction.mockResolvedValue({
      ok: { ...action, status: "applied", result: { ok: true } },
    })
    const { result, client } = setup()

    const sibling = { ...action, id: "action-2", status: "pending" }
    const otherTool = {
      ...action,
      id: "action-3",
      toolName: "slack__send_message",
      status: "pending",
    }
    client.setQueryData(["recipe-run", "run-1"], {
      id: "run-1",
      recipeId: "r1",
      status: "awaiting_approval",
      actions: [{ ...action, status: "pending" }, sibling],
      stepRuns: [{ id: "step-run-1", status: "awaiting_approval" }],
    })
    client.setQueryData(
      ["recipe-pending-actions", "", "workflow-user"],
      [{ ...action, status: "pending" }, sibling, otherTool]
    )

    await result.mutate({
      actionId: "action-1",
      apply: true,
      always: true,
      runId: "run-1",
    })
    flush()

    const cachedRun = client.getQueryData<{
      status: string
      actions: { id: string; status: string }[]
      stepRuns: { id: string; status: string }[]
    }>(["recipe-run", "run-1"])
    expect(cachedRun?.status).toBe("running")
    expect(cachedRun?.stepRuns[0]?.status).toBe("running")
    expect(cachedRun?.actions.map((a) => [a.id, a.status])).toEqual([
      ["action-1", "applied"],
      ["action-2", "applied"],
    ])

    const cachedInbox = client.getQueryData<{ id: string }[]>([
      "recipe-pending-actions",
      "",
      "workflow-user",
    ])
    expect(cachedInbox?.map((a) => a.id)).toEqual(["action-3"])
  })
})
