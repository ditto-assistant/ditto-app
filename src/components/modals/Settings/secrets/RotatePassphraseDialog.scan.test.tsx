import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

const fixture = vi.hoisted(() => ({
  code: `ditto_rec_${"0123456789abcdef".repeat(4)}`,
  recover: vi.fn(),
  rotate: vi.fn(),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useRecoverPassphrase: () => ({ isPending: false, mutate: fixture.recover }),
  useRotatePassphrase: () => ({ isPending: false, mutate: fixture.rotate }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("./RecoveryScanner", () => ({
  default: (props: { onScan: (code: string) => void }) => (
    <button type="button" onClick={() => props.onScan(fixture.code)}>
      Synthetic scan
    </button>
  ),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
describe("scan into the existing recovery form", () => {
  it("fills the code and requires an explicit passphrase submission", () => {
    fixture.recover.mockResolvedValue({})
    fixture.rotate.mockResolvedValue({})
    render(() => <RotatePassphraseDialog open onClose={vi.fn()} />)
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
    expect(fixture.recover).toHaveBeenCalledExactlyOnceWith({
      recoveryCode: fixture.code,
      newPassphrase: "Synthetic new passphrase",
    })
    expect(fixture.rotate).not.toHaveBeenCalled()
  })
})
