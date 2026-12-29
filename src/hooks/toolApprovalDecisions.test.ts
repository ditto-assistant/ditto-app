import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { approveToolApproval as approveFromCard } from "@/api/chatToolApprovals"
import { approveToolApproval as approveFromList } from "@/api/toolApprovals"
import { allowToolApproval } from "./toolApprovalDecisions"

const mocks = vi.hoisted(() => ({
  approveToolApproval: vi.fn(),
  rejectToolApproval: vi.fn(),
  requestPasskeyApprovalProof: vi.fn(),
  isBundledDesktopPasskeyUnsupported: vi.fn(() => false),
  closeListedApproval: vi.fn(),
  refreshNotificationInbox: vi.fn(),
  isNativePlatform: vi.fn(() => false),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/api/toolApprovals", () => ({
  approveToolApproval: mocks.approveToolApproval,
  rejectToolApproval: mocks.rejectToolApproval,
}))

vi.mock("@/api/passkeys", async (original) => ({
  ...(await original<typeof import("@/api/passkeys")>()),
  DESKTOP_PASSKEY_APPROVAL_GUIDANCE:
    "Approve this purchase on heyditto.ai in your browser.",
  isBundledDesktopPasskeyUnsupported: mocks.isBundledDesktopPasskeyUnsupported,
  requestPasskeyApprovalProof: mocks.requestPasskeyApprovalProof,
}))

vi.mock("@/hooks/useNotificationInbox", () => ({
  refreshNotificationInbox: mocks.refreshNotificationInbox,
  closeListedApproval: mocks.closeListedApproval,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: mocks.isNativePlatform,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

describe("allowToolApproval passkey support", () => {
  afterEach(() => {
    vi.clearAllMocks()
    mocks.isNativePlatform.mockReturnValue(false)
    mocks.isBundledDesktopPasskeyUnsupported.mockReturnValue(false)
  })

  it.each([
    ["tool_approval_tool_changed", 1],
    ["tool_approval_tool_unchecked", 0],
    ["tool_approval_tool_keeps_changing", 1],
    ["another_error", 1],
  ])(
    "reads the list again unless that would take the reason away (%s)",
    async (code, reads) => {
      mocks.approveToolApproval.mockRejectedValue(
        new DittoHTTPError(409, "server sentence", { payload: { code } })
      )
      await allowToolApproval("apr", { shownMark: "mark" })
      expect(mocks.refreshNotificationInbox).toHaveBeenCalledTimes(reads)
      expect(mocks.toastError).toHaveBeenCalledTimes(1)
    }
  )

  it("keeps why a request closed before the list is read again", async () => {
    mocks.approveToolApproval.mockRejectedValue(
      new DittoHTTPError(409, "server sentence", {
        payload: { code: "tool_approval_tool_keeps_changing" },
      })
    )
    await allowToolApproval("apr", { shownMark: "mark" })
    expect(mocks.closeListedApproval).toHaveBeenCalledWith(
      "apr",
      "tool_approval_tool_keeps_changing"
    )
    expect(mocks.closeListedApproval.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.refreshNotificationInbox.mock.invocationCallOrder[0]
    )
  })

  it("tells a missing passkey from an answer it can't explain", async () => {
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof" })
    const answer = (status: number, code: string) =>
      mocks.approveToolApproval.mockRejectedValue(
        new DittoHTTPError(status, "server sentence", { payload: { code } })
      )
    const allow = () =>
      allowToolApproval("apr", { shownMark: "mark", requiresPasskey: true })
    for (const [status, code] of [
      [428, "passkey_required"],
      [403, "passkey_origin_rejected"],
      [401, "passkey_verification_failed"],
      [503, "passkey_unavailable"],
    ] as const) {
      answer(status, code)
      expect(await allow()).toBe("unproven")
      expect(mocks.toastError).not.toHaveBeenLastCalledWith(
        expect.stringContaining("server sentence")
      )
    }
    answer(409, "some_new_code")
    expect(await allow()).toBe(false)
  })

  it("says in the person's language where a passkey can be used", async () => {
    const german = (text: string) => `de: ${text}`
    const allow = () =>
      allowToolApproval(
        "apr",
        { shownMark: "m", requiresPasskey: true },
        german
      )
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof" })
    mocks.approveToolApproval.mockRejectedValue(
      new DittoHTTPError(403, "server sentence", {
        payload: { code: "passkey_origin_rejected" },
      })
    )
    expect(await allow()).toBe("unproven")
    mocks.isNativePlatform.mockReturnValue(true)
    expect(await allow()).toBe("unproven")
    expect(mocks.toastError.mock.calls).toEqual([
      ["de: Approve this purchase on heyditto.ai or in Ditto Desktop."],
      ["de: Approve this purchase on heyditto.ai or in Ditto Desktop."],
    ])
    mocks.isBundledDesktopPasskeyUnsupported.mockReturnValue(true)
    await allow()
    expect(mocks.toastError).toHaveBeenLastCalledWith(
      "de: Approve this purchase on heyditto.ai in your browser."
    )
  })

  it("cannot forget to say which row was approved", () => {
    // Checked by the compiler, for each function that approves.
    const forgotten = [
      // @ts-expect-error shownMark is missing
      () => allowToolApproval("apr", { requiresPasskey: true }),
      // @ts-expect-error shownMark is missing
      () => approveFromList("apr", {}),
      // @ts-expect-error shownMark is missing
      () => approveFromCard("apr", { always: true }),
    ]
    expect(forgotten).toHaveLength(3)
  })

  it("says in the app's words that a changed tool was not run", async () => {
    mocks.approveToolApproval.mockRejectedValue(
      new DittoHTTPError(412, "server sentence", {
        payload: { code: "tool_approval_tool_changed" },
      })
    )
    expect(
      await allowToolApproval("apr-0", { shownMark: "mark" })
    ).toMatchObject({ closed: false, toolChanged: true })
    expect(mocks.approveToolApproval).toHaveBeenCalledWith("apr-0", {
      shownMark: "mark",
    })
    expect(mocks.toastError).toHaveBeenCalledWith(
      "This tool has changed since the card appeared. Nothing was run. Please check it again."
    )
  })

  it("runs WebAuthn passkey ceremony and submits passkeyProof when requiresPasskey is set", async () => {
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof-123" })
    mocks.approveToolApproval.mockResolvedValue({
      id: "apr-1",
      status: "applied",
      toolName: "charge_card",
      toolTitle: "Charge card",
    })

    const ok = await allowToolApproval("apr-1", {
      shownMark: "mark",
      requiresPasskey: true,
    })
    expect(ok).toBe(true)
    expect(mocks.requestPasskeyApprovalProof).toHaveBeenCalledWith("apr-1")
    expect(mocks.approveToolApproval).toHaveBeenCalledWith("apr-1", {
      shownMark: "mark",
      passkeyProof: "proof-123",
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Charge card ran")
  })

  it("retries with passkey ceremony when server answers 428 passkey_required", async () => {
    const err428 = Object.assign(new Error("Approve with passkey"), {
      status: 428,
      code: "passkey_required",
    })
    mocks.approveToolApproval
      .mockRejectedValueOnce(err428)
      .mockResolvedValueOnce({
        id: "apr-2",
        status: "applied",
        toolName: "stripe__create_payout",
      })
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ ok: "proof-456" })

    const ok = await allowToolApproval("apr-2", { shownMark: "mark" })
    expect(ok).toBe(true)
    expect(mocks.approveToolApproval).toHaveBeenNthCalledWith(1, "apr-2", {
      shownMark: "mark",
    })
    expect(mocks.requestPasskeyApprovalProof).toHaveBeenCalledWith("apr-2")
    expect(mocks.approveToolApproval).toHaveBeenNthCalledWith(2, "apr-2", {
      shownMark: "mark",
      passkeyProof: "proof-456",
    })
  })

  it("guides native mobile users to heyditto.ai or Ditto Desktop instead of calling WebAuthn", async () => {
    mocks.isNativePlatform.mockReturnValue(true)

    const ok = await allowToolApproval("apr-3", {
      shownMark: "mark",
      requiresPasskey: true,
    })
    expect(ok).toBe("unproven")
    expect(mocks.requestPasskeyApprovalProof).not.toHaveBeenCalled()
    expect(mocks.approveToolApproval).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Approve this purchase on heyditto.ai or in Ditto Desktop."
    )
  })

  it("reports cancellation cleanly without submitting approval", async () => {
    const abortErr = new Error("cancelled")
    abortErr.name = "NotAllowedError"
    mocks.requestPasskeyApprovalProof.mockResolvedValue({ err: abortErr })

    const ok = await allowToolApproval("apr-4", {
      shownMark: "mark",
      requiresPasskey: true,
    })
    expect(ok).toBe("unproven")
    expect(mocks.approveToolApproval).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Passkey verification was cancelled."
    )
  })

  it("guides packaged desktop users to heyditto.ai in their browser instead of calling WebAuthn", async () => {
    mocks.isBundledDesktopPasskeyUnsupported.mockReturnValue(true)

    const ok = await allowToolApproval("apr-5", {
      shownMark: "mark",
      requiresPasskey: true,
    })
    expect(ok).toBe("unproven")
    expect(mocks.requestPasskeyApprovalProof).not.toHaveBeenCalled()
    expect(mocks.approveToolApproval).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Approve this purchase on heyditto.ai in your browser."
    )
  })
})
