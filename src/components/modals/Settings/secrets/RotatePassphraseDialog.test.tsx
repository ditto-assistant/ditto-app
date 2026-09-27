/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

const mocks = vi.hoisted(() => ({ rotate: vi.fn(), recover: vi.fn() }))

vi.mock("@/hooks/useSecrets", () => ({
  useRotatePassphrase: () => ({ mutate: mocks.rotate, isPending: false }),
  useRecoverPassphrase: () => ({ mutate: mocks.recover, isPending: false }),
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
