import { describe, expect, it } from "vitest"
import {
  DittoBackendError,
  DittoHTTPError,
  ProblemDetailError,
} from "@/types/errors"
import {
  isVaultLockedError,
  normalizeRecoveryCode,
  vaultActionErrorMessage,
  vaultErrorMessage,
  vaultLockedMessage,
  vaultRetryAfterMs,
} from "./secretsErrors"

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

// t that performs {{param}} interpolation, so a wait shows up in the copy.
const ti = (key: string, params?: Record<string, string | number>) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
    : key

// The errs body the secrets routes send for a lockout.
const locked = (retryAfterMs?: number) => {
  // action and retryAfterMs ride on the errs body beyond BackendErrorPayload.
  const body = {
    status: 429,
    message: "too many wrong passphrases; wait before trying again",
    code: "vault_locked",
    action: "wait",
    retryAfterMs,
  }
  return new DittoBackendError(body)
}

describe("vault_locked", () => {
  it("says how long to wait and that the recovery kit is the way round it", () => {
    const copy = vaultErrorMessage(locked(14 * 60_000 + 1), "rotate", ti)
    expect(copy).toMatch(/Try again in 15 minutes/)
    expect(copy).toMatch(/recovery kit/)
    expect(copy).not.toMatch(/HTTP|429/)
  })

  it("rounds a short wait to plain words", () => {
    expect(vaultLockedMessage(locked(5_000), ti)).toMatch(/a few seconds/)
    expect(vaultLockedMessage(locked(50_000), ti)).toMatch(/in 1 minute/)
    expect(vaultLockedMessage(locked(), ti)).toMatch(/Wait a few minutes/)
  })

  it("reads the wait from a problem+json refusal too", () => {
    const problem = new ProblemDetailError({
      type: "https://heyditto.ai/problems/memory-encryption/vault_locked",
      title: "Vault locked for now",
      status: 429,
      detail: "Too many wrong passphrases.",
      code: "vault_locked",
      retryAfterMs: 3 * 60_000,
    })
    expect(isVaultLockedError(problem)).toBe(true)
    expect(vaultRetryAfterMs(problem)).toBe(3 * 60_000)
    expect(vaultLockedMessage(problem, ti)).toMatch(/3 minutes/)
  })

  // A lockout was a bare 429 before the code existed; status alone must not
  // be read as a lock (the KDF-busy answer on other routes is a 429 too).
  it("is keyed off the code, not the status", () => {
    expect(isVaultLockedError(http(429, "busy"))).toBe(false)
  })

  it("replaces the raw server message on the passphrase-gated actions", () => {
    expect(vaultActionErrorMessage(locked(60_000), ti)).toMatch(
      /Too many wrong passphrases/
    )
    const wrong = new DittoBackendError({
      status: 403,
      message: "incorrect secrets passphrase",
      code: "bad_passphrase",
    })
    expect(vaultActionErrorMessage(wrong, ti)).toMatch(/recovery kit/)
    expect(vaultActionErrorMessage(http(500, "boom"), ti)).toBeUndefined()
  })
})

describe("vaultErrorMessage for a recovery kit replacement", () => {
  it("sends a wrong current passphrase to the recovery kit", () => {
    const copy = vaultErrorMessage(
      http(403, "incorrect secrets passphrase"),
      "reissue",
      t
    )
    expect(copy).toMatch(/isn't your current passphrase/)
    expect(copy).toMatch(/recovery kit/)
  })

  it("explains a replacement that lost the race to another window", () => {
    const changed = new DittoBackendError({
      status: 409,
      message: "your recovery kit was just replaced",
      code: "recovery_kit_changed",
    })
    expect(vaultErrorMessage(changed, "reissue", t)).toMatch(
      /replaced in another window/
    )
  })

  it("reassures that the current kit still works when it failed", () => {
    expect(vaultErrorMessage(http(500, "boom"), "reissue", t)).toMatch(
      /current kit still works/
    )
  })
})
