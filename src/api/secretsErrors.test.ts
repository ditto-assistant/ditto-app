import { describe, expect, it } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { normalizeRecoveryCode, vaultErrorMessage } from "./secretsErrors"

const t = (key: string) => key
// What fetchDittoAPI builds from the keyring routes' plain errs bodies.
const http = (status: number, message: string) =>
  new DittoHTTPError(status, `HTTP ${status}: ${message}`)

describe("vaultErrorMessage", () => {
  // A locked-out user who mistypes their RECOVERY CODE used to be told their
  // passphrase was incorrect — the one thing they no longer have.
  it("talks about the recovery code, not the passphrase, on the recovery path", () => {
    const copy = vaultErrorMessage(
      http(403, "incorrect secrets passphrase"),
      "recover",
      t
    )
    expect(copy).toMatch(/recovery code didn't work/)
    expect(copy).not.toMatch(/passphrase/i)
    expect(copy).not.toMatch(/HTTP/)
  })

  it("points a wrong current passphrase at the recovery route", () => {
    const copy = vaultErrorMessage(
      http(403, "incorrect secrets passphrase"),
      "rotate",
      t
    )
    expect(copy).toMatch(/Use my recovery code/)
  })

  it("never shows the server's technical message", () => {
    for (const status of [400, 401, 409, 429, 500, 503]) {
      for (const action of ["setup", "rotate", "recover"] as const) {
        const copy = vaultErrorMessage(
          http(status, "secrets vault is already set up"),
          action,
          t
        )
        expect(copy).not.toMatch(/HTTP|secrets vault is/)
      }
    }
    expect(
      vaultErrorMessage(new TypeError("Failed to fetch"), "setup", t)
    ).toMatch(/couldn't create your vault/)
  })

  it("says lockout means wait or use the recovery code", () => {
    expect(
      vaultErrorMessage(http(429, "too many failed"), "rotate", t)
    ).toMatch(/recovery code/)
  })
})

describe("normalizeRecoveryCode", () => {
  const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`

  // The printed kit wraps the code at 48 characters; phones capitalise.
  it("accepts the code as typed from the wrapped, printed kit", () => {
    const typed = `Ditto_rec_${"0123456789ABCDEF".repeat(2)}012345\n  ${"6789abcdef"}${"0123456789abcdef".repeat(1)} `
    expect(normalizeRecoveryCode(typed)).toBe(code)
    expect(
      normalizeRecoveryCode(`${code.slice(0, 48)} ${code.slice(48)}`)
    ).toBe(code)
  })
})
