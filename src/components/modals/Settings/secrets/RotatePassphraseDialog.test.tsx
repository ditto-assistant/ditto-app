/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

const mocks = vi.hoisted(() => ({
  rotate: vi.fn(),
  recover: vi.fn(),
  reissue: vi.fn(),
}))

vi.mock("@/hooks/useSecrets", () => ({
  useRotatePassphrase: () => ({ mutate: mocks.rotate, isPending: false }),
  useRecoverPassphrase: () => ({ mutate: mocks.recover, isPending: false }),
  useReissueRecoveryKit: () => ({ mutate: mocks.reissue, isPending: false }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`

describe("RotatePassphraseDialog recovery route", () => {
  it("accepts the code as typed from the wrapped, printed kit", () => {
    render(() => <RotatePassphraseDialog open onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole("tab", { name: /Use my recovery code/i }))

    const field = screen.getByLabelText(/Recovery code/i) as HTMLInputElement
    // Typed from the page: the PDF wraps at 48 characters, and a phone
    // capitalises the first letter.
    fireEvent.input(field, {
      target: {
        value: `D${code.slice(1, 48).toUpperCase()} ${code.slice(48)}`,
      },
    })
    const pass = "a brand new passphrase"
    fireEvent.input(screen.getByLabelText(/^New passphrase/i), {
      target: { value: pass },
    })
    fireEvent.input(screen.getByLabelText(/Confirm new passphrase/i), {
      target: { value: pass },
    })
    fireEvent.click(screen.getByRole("button", { name: /Change passphrase/i }))

    expect(mocks.recover).toHaveBeenCalledTimes(1)
    expect(mocks.recover.mock.calls[0][0]).toEqual({
      recoveryCode: code,
      newPassphrase: pass,
    })
  })

  // The code is a bearer secret: no autocorrect/capitalisation mangling it,
  // no spellcheck service seeing it, no browser form history keeping it.
  it("keeps the recovery code out of autofill history and spellcheck", () => {
    render(() => <RotatePassphraseDialog open onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole("tab", { name: /Use my recovery code/i }))
    const field = screen.getByLabelText(/Recovery code/i)
    expect(field.getAttribute("autocomplete")).toBe("off")
    expect(field.getAttribute("autocapitalize")).toBe("none")
    expect(field.getAttribute("autocorrect")).toBe("off")
    expect(field.getAttribute("spellcheck")).toBe("false")
  })
})

describe("RotatePassphraseDialog entry points", () => {
  it("opens on the recovery code when asked to", () => {
    render(() => (
      <RotatePassphraseDialog open initialMode="recovery" onClose={vi.fn()} />
    ))
    expect(screen.getByLabelText(/Recovery code/i)).toBeTruthy()
  })

  it("switches to the recovery route from the current-passphrase field", () => {
    render(() => <RotatePassphraseDialog open onClose={vi.fn()} />)
    fireEvent.click(
      screen.getByRole("button", { name: /Forgot your passphrase/i })
    )
    expect(screen.getByLabelText(/Recovery code/i)).toBeTruthy()
  })
})

describe("RotatePassphraseDialog after a recovery", () => {
  const NEW_PASS = "a brand new passphrase"
  const NEW_CODE = `ditto_rec_${"a".repeat(64)}`

  function recoverSuccessfully(onClose = vi.fn()) {
    mocks.recover.mockImplementation(
      (_v: unknown, opts?: { onSuccess?: () => void }) => opts?.onSuccess?.()
    )
    render(() => (
      <RotatePassphraseDialog open initialMode="recovery" onClose={onClose} />
    ))
    fireEvent.input(screen.getByLabelText(/Recovery code/i), {
      target: { value: code },
    })
    fireEvent.input(screen.getByLabelText(/^New passphrase/i), {
      target: { value: NEW_PASS },
    })
    fireEvent.input(screen.getByLabelText(/Confirm new passphrase/i), {
      target: { value: NEW_PASS },
    })
    fireEvent.click(screen.getByRole("button", { name: /Change passphrase/i }))
    return onClose
  }

  // The used code was just typed on this device; offer to retire it without
  // asking for the passphrase the user set a second ago.
  it("offers to replace the kit, authorised by the passphrase just set", () => {
    const onClose = recoverSuccessfully()
    expect(onClose).not.toHaveBeenCalled()
    expect(
      screen.getByText(/You just typed its code on this device/)
    ).toBeTruthy()
    mocks.reissue.mockImplementation(
      (
        _p: string,
        opts?: { onSuccess?: (r: { recoveryCode: string }) => void }
      ) => opts?.onSuccess?.({ recoveryCode: NEW_CODE })
    )
    fireEvent.click(
      screen.getByRole("button", { name: /Replace my recovery kit/i })
    )
    expect(mocks.reissue).toHaveBeenCalledTimes(1)
    expect(mocks.reissue.mock.calls[0][0]).toBe(NEW_PASS)
    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      NEW_CODE
    )

    // No way out but acknowledging it.
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("lets the user keep the kit they have", () => {
    const onClose = recoverSuccessfully()
    fireEvent.click(
      screen.getByRole("button", { name: /Keep my current kit/i })
    )
    expect(mocks.reissue).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
