import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import ReplaceRecoveryKitDialog from "./ReplaceRecoveryKitDialog"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  uid: "vault-owner",
  track: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/hooks/useSecrets", () => ({
  useReissueRecoveryKit: () => ({
    mutate: mocks.mutate,
    get isPending() {
      return mocks.isPending
    },
  }),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

vi.mock("./RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <div data-testid="mock-recovery-kit">{props.code}</div>
  ),
}))

afterEach(() => {
  cleanup()
  mocks.mutate.mockReset()
  mocks.track.mockReset()
  mocks.isPending = false
  mocks.uid = "vault-owner"
})

describe("ReplaceRecoveryKitDialog", () => {
  const freshCode = `ditto_rec_${"c".repeat(64)}`

  it("requires the current passphrase, shows the new kit once, and gates Done on acknowledgement", async () => {
    mocks.mutate.mockResolvedValue({
      recoveryCode: freshCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    const onClose = vi.fn()
    render(() => <ReplaceRecoveryKitDialog open onClose={onClose} />)
    flush()

    const submit = screen.getByRole("button", { name: "Replace recovery kit" })
    expect(submit).toBeDisabled()

    const input = screen.getByLabelText("Vault passphrase") as HTMLInputElement
    expect(input.getAttribute("autocomplete")).toBe("current-password")
    fireEvent.input(input, {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
    expect(submit).not.toBeDisabled()

    fireEvent.click(submit)
    flush()

    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      "synthetic vault passphrase"
    )
    await screen.findByText("Save your new recovery kit")
    expect(screen.getByTestId("reissued-recovery-code").textContent).toBe(
      freshCode
    )

    // Focus moves to the new heading for screen readers.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Save your new recovery kit" })
      )
    )

    // Unloading the page while the only copy is visible must ask first.
    const beforeDone = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(beforeDone)
    expect(beforeDone.defaultPrevented).toBe(true)

    const done = screen.getByRole("button", { name: "Done" })
    expect(done).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId("reissued-recovery-ack"))
    flush()
    expect(done).not.toBeDisabled()

    fireEvent.click(done)
    flush()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()

    const afterDone = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(afterDone)
    expect(afterDone.defaultPrevented).toBe(false)
  })

  it.each([
    [
      "bad_passphrase",
      403,
      "That isn't your vault passphrase. Check it and try again.",
    ],
    [
      "vault_locked",
      429,
      "Too many wrong passphrases. Wait before trying again, or reset your passphrase with your recovery kit.",
    ],
    [
      "recovery_kit_changed",
      409,
      "Another window or device issued a newer recovery kit. Use that code, or try again to create a new one.",
    ],
  ] as const)(
    "shows %s inline without leaking server detail or closing the dialog",
    async (code, status, expectedCopy) => {
      mocks.mutate.mockRejectedValueOnce(
        new DittoBackendError({
          status,
          code,
          message: "internal-secret-detail",
          ref: "ref-kit-1",
        })
      )
      const onClose = vi.fn()
      render(() => <ReplaceRecoveryKitDialog open onClose={onClose} />)
      flush()

      fireEvent.input(screen.getByLabelText("Vault passphrase"), {
        target: { value: "wrong-passphrase" },
      })
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Replace recovery kit" })
      )
      flush()

      const alert = await screen.findByRole("alert")
      expect(alert.textContent).toContain(expectedCopy)
      expect(alert.textContent).toContain("Reference: ref-kit-1")
      expect(alert.textContent).not.toContain("internal-secret-detail")
      expect(onClose).not.toHaveBeenCalled()
      expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()
    }
  )
})
