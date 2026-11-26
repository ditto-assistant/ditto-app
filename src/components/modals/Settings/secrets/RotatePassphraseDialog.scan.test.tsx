import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

const fixture = vi.hoisted(() => ({
  code: `ditto_rec_${"0123456789abcdef".repeat(4)}`,
  reissuedCode: `ditto_rec_${"fedcba9876543210".repeat(4)}`,
  recover: vi.fn(),
  rotate: vi.fn(),
  reissue: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "vault-owner" }) }),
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
})
