import { createSignal, flush } from "solid-js"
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

const [uid, setUid] = createSignal<string | undefined>("vault-owner")
const [isPending, setIsPending] = createSignal(false)

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  track: vi.fn(),
  sendErrorFeedback: vi.fn(),
  toastWarning: vi.fn(),
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  sendErrorFeedback: mocks.sendErrorFeedback,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    warning: mocks.toastWarning,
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
  useReissueRecoveryKit: () => ({
    mutate: mocks.mutate,
    get isPending() {
      return isPending()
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
  mocks.sendErrorFeedback.mockReset()
  mocks.toastWarning.mockReset()
  setIsPending(false)
  setUid("vault-owner")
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

  it("captures a reportable error before closing when Send feedback is clicked", async () => {
    mocks.mutate.mockRejectedValueOnce(
      new DittoBackendError({
        status: 500,
        code: "internal_error",
        message: "server failure",
        ref: "ref-kit-500",
      })
    )
    const onClose = vi.fn()
    render(() => <ReplaceRecoveryKitDialog open onClose={onClose} />)
    flush()

    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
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
    expect(mocks.sendErrorFeedback).toHaveBeenCalledTimes(1)
    expect(mocks.sendErrorFeedback.mock.calls[0][0]).toMatchObject({
      status: 500,
      referenceId: "ref-kit-500",
    })
  })

  it("preserves typed input while initial auth identity resolves, and resets on a later account switch", () => {
    setUid(undefined)
    const onClose = vi.fn()
    render(() => <ReplaceRecoveryKitDialog open onClose={onClose} />)
    flush()

    const input = screen.getByLabelText("Vault passphrase") as HTMLInputElement
    fireEvent.input(input, { target: { value: "typed before auth ready" } })
    flush()

    setUid("vault-owner")
    flush()
    expect(input.value).toBe("typed before auth ready")
    expect(onClose).not.toHaveBeenCalled()

    setUid("other-user")
    flush()
    expect(input.value).toBe("")
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("treats a pre-auth mutation token as stale and warns once auth identity resolves while reissue is in flight", async () => {
    setUid(undefined)
    let resolveReissue!: (value: {
      recoveryCode: string
      issuedAt: string
    }) => void
    mocks.mutate.mockReturnValueOnce(
      new Promise<{ recoveryCode: string; issuedAt: string }>((resolve) => {
        resolveReissue = resolve
      })
    )
    render(() => <ReplaceRecoveryKitDialog open onClose={vi.fn()} />)
    flush()

    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()

    setUid("vault-owner")
    flush()

    resolveReissue({
      recoveryCode: freshCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    await waitFor(() =>
      expect(mocks.toastWarning).toHaveBeenCalledWith(
        "Your recovery kit was replaced, but the new code wasn't shown. Replace your recovery kit again from that account to get a new code."
      )
    )
    expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()
  })

  it("warns the user without rendering the stale code if an account switch happens while reissue is pending", async () => {
    let resolveReissue!: (value: {
      recoveryCode: string
      issuedAt: string
    }) => void
    mocks.mutate.mockReturnValueOnce(
      new Promise<{ recoveryCode: string; issuedAt: string }>((resolve) => {
        resolveReissue = resolve
      })
    )
    const onClose = vi.fn()
    render(() => <ReplaceRecoveryKitDialog open onClose={onClose} />)
    flush()

    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()

    setUid("other-user")
    flush()
    expect(onClose).toHaveBeenCalledTimes(1)

    resolveReissue({
      recoveryCode: freshCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    await waitFor(() =>
      expect(mocks.toastWarning).toHaveBeenCalledWith(
        "Your recovery kit was replaced, but the new code wasn't shown. Replace your recovery kit again from that account to get a new code."
      )
    )
    expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()
  })

  it("warns the user without rendering if the dialog unmounts while reissue is pending", async () => {
    let resolveReissue!: (value: {
      recoveryCode: string
      issuedAt: string
    }) => void
    mocks.mutate.mockReturnValueOnce(
      new Promise<{ recoveryCode: string; issuedAt: string }>((resolve) => {
        resolveReissue = resolve
      })
    )
    const view = render(() => (
      <ReplaceRecoveryKitDialog open onClose={vi.fn()} />
    ))
    flush()

    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Replace recovery kit" })
    )
    flush()

    view.unmount()

    resolveReissue({
      recoveryCode: freshCode,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId("reissued-recovery-code")).toBeNull()
  })

  it("registers and cleans up the in-flight beforeunload guard as isPending toggles", () => {
    const dispatchUnload = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    render(() => <ReplaceRecoveryKitDialog open onClose={vi.fn()} />)
    flush()
    expect(dispatchUnload()).toBe(false)

    setIsPending(true)
    flush()
    expect(dispatchUnload()).toBe(true)

    setIsPending(false)
    flush()
    expect(dispatchUnload()).toBe(false)
  })
})
