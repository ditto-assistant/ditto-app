import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

const [uid, setUid] = createSignal<string | undefined>("vault-owner")

const fixture = vi.hoisted(() => ({
  code: `ditto_rec_${"0123456789abcdef".repeat(4)}`,
  reissuedCode: `ditto_rec_${"fedcba9876543210".repeat(4)}`,
  recover: vi.fn(),
  rotate: vi.fn(),
  reissue: vi.fn(),
  sendErrorFeedback: vi.fn(),
  toastWarning: vi.fn(),
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  sendErrorFeedback: fixture.sendErrorFeedback,
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    warning: fixture.toastWarning,
    success: vi.fn(),
    error: vi.fn(),
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const current = uid()
      return current ? { uid: current } : null
    },
  }),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useRecoverPassphrase: () => ({ isPending: false, mutate: fixture.recover }),
  useRotatePassphrase: () => ({ isPending: false, mutate: fixture.rotate }),
  useReissueRecoveryKit: () => ({ isPending: false, mutate: fixture.reissue }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("./RecoveryScanner", () => ({
  default: (props: { onScan: (code: string) => void }) => (
    <button type="button" onClick={() => props.onScan(fixture.code)}>
      Synthetic scan
    </button>
  ),
}))
vi.mock("./RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <div data-testid="mock-recovery-kit">{props.code}</div>
  ),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setUid("vault-owner")
})
describe("scan into the existing recovery form", () => {
  const fillAndRecover = (onClose = vi.fn()) => {
    render(() => <RotatePassphraseDialog open onClose={onClose} />)
    flush()
    fireEvent.click(screen.getByRole("tab", { name: "Use my recovery code" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Synthetic scan" }))
    flush()
    expect(
      (screen.getByLabelText("Recovery code") as HTMLInputElement).value
    ).toBe(fixture.code)
    expect(fixture.recover).not.toHaveBeenCalled()
    const submit = screen.getByRole("button", { name: "Change passphrase" })
    expect(submit.hasAttribute("disabled")).toBe(true)
    fireEvent.input(screen.getByLabelText("New passphrase"), {
      target: { value: "Synthetic new passphrase" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Confirm new passphrase"), {
      target: { value: "Synthetic new passphrase" },
    })
    flush()
    expect(submit.hasAttribute("disabled")).toBe(false)
    expect(fixture.recover).not.toHaveBeenCalled()
    fireEvent.click(submit)
    flush()
    return onClose
  }

  it("fills the code, requires confirmation, and offers to replace the recovery kit afterwards", async () => {
    fixture.recover.mockResolvedValue({ status: "recovered" })
    fixture.rotate.mockResolvedValue({ status: "rotated" })
    const onClose = fillAndRecover()
    expect(fixture.recover).toHaveBeenCalledExactlyOnceWith({
      recoveryCode: fixture.code,
      newPassphrase: "Synthetic new passphrase",
    })
    expect(fixture.rotate).not.toHaveBeenCalled()
    await screen.findByText("Replace your recovery kit?")
    expect(fixture.reissue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Keep current kit" }))
    flush()
    expect(fixture.reissue).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("reissues a fresh recovery kit when chosen after recovery and gates Done on saving", async () => {
    fixture.recover.mockResolvedValue({ status: "recovered" })
    fixture.reissue.mockResolvedValue({
      recoveryCode: fixture.reissuedCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    const onClose = fillAndRecover()
    await screen.findByText("Replace your recovery kit?")
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()
    expect(fixture.reissue).toHaveBeenCalledExactlyOnceWith(
      "Synthetic new passphrase"
    )
    await screen.findByText("Save your new recovery kit")
    expect(screen.getByTestId("reissued-recovery-code").textContent).toBe(
      fixture.reissuedCode
    )
    const done = screen.getByRole("button", { name: "Done" })
    expect(done).toBeDisabled()
    fireEvent.click(screen.getByTestId("reissued-recovery-ack"))
    flush()
    expect(done).not.toBeDisabled()
    fireEvent.click(done)
    flush()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("captures a reportable reissue error before closing when Send feedback is clicked", async () => {
    fixture.recover.mockResolvedValue({ status: "recovered" })
    fixture.reissue.mockRejectedValueOnce(
      new DittoBackendError({
        status: 500,
        code: "internal_error",
        message: "server failure",
        ref: "ref-post-recovery-500",
      })
    )
    const onClose = fillAndRecover()
    await screen.findByText("Replace your recovery kit?")
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()

    const feedbackButton = await screen.findByRole("button", {
      name: "Send feedback",
    })
    fireEvent.click(feedbackButton)
    flush()

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(fixture.sendErrorFeedback).toHaveBeenCalledTimes(1)
    expect(fixture.sendErrorFeedback.mock.calls[0][0]).toMatchObject({
      status: 500,
      referenceId: "ref-post-recovery-500",
    })
  })

  it("preserves typed input while initial auth identity resolves, and resets on a later account switch", () => {
    setUid(undefined)
    const onClose = vi.fn()
    render(() => <RotatePassphraseDialog open onClose={onClose} />)
    flush()

    const currentInput = screen.getByLabelText(
      "Current passphrase"
    ) as HTMLInputElement
    fireEvent.input(currentInput, {
      target: { value: "typed before auth ready" },
    })
    flush()

    setUid("vault-owner")
    flush()
    expect(currentInput.value).toBe("typed before auth ready")
    expect(onClose).not.toHaveBeenCalled()

    setUid("other-user")
    flush()
    expect(currentInput.value).toBe("")
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("warns without rendering the stale code if an account switch happens during post-recovery reissue", async () => {
    fixture.recover.mockResolvedValue({ status: "recovered" })
    let resolveReissue!: (value: {
      recoveryCode: string
      issuedAt: string
    }) => void
    fixture.reissue.mockReturnValueOnce(
      new Promise<{ recoveryCode: string; issuedAt: string }>((resolve) => {
        resolveReissue = resolve
      })
    )
    const onClose = fillAndRecover()
    await screen.findByText("Replace your recovery kit?")
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()

    setUid("other-user")
    flush()
    expect(onClose).toHaveBeenCalledTimes(1)

    resolveReissue({
      recoveryCode: fixture.reissuedCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    await waitFor(() =>
      expect(fixture.toastWarning).toHaveBeenCalledWith(
        "Your recovery kit was replaced, but the new code wasn't shown. Replace your recovery kit again from that account to get a new code."
      )
    )
    expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()
  })
})
