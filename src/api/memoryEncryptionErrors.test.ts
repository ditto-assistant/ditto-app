import { describe, expect, it } from "vitest"
import {
  DittoBackendError,
  DittoHTTPError,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import {
  enrolBlockedMessage,
  memoryEncryptionErrorMessage,
} from "./memoryEncryptionErrors"

const t = (key: string) => key

function problem(code: string, detail = "server detail", status = 400) {
  return new ProblemDetailError({
    type: `https://heyditto.ai/problems/memory-encryption/${code}`,
    title: "short",
    status,
    detail,
    code,
  })
}

const CODES: Array<[string, RegExp]> = [
  ["vault_not_configured", /Set up your secrets vault first/],
  // A wrong passphrase must also say where the way back in is.
  ["bad_passphrase", /isn't your vault passphrase.*Settings > Secrets/],
  ["not_owner", /Only this graph's owner/],
  ["company_graph", /Company graphs can't be encrypted/],
  ["shared_graph", /Shared graphs can't be encrypted/],
  ["feature_disabled", /isn't available on your account/],
  ["sealed_tier_unavailable", /Sealing a graph isn't available/],
  ["backfill_in_progress", /still encrypting the memories it already had/],
  ["already_enrolled", /already encrypted/],
  ["unattended_unavailable", /can't be used while you're away/],
  ["mode_irreversible", /can't be turned off from the app/],
  ["kdf_busy", /busy checking passphrases/],
]

describe("memoryEncryptionErrorMessage", () => {
  // The contract's whole point: copy keyed off `code`, so each refusal says
  // what to do rather than echoing a factory string.
  it.each(CODES)("gives %s its own copy", (code, expected) => {
    const message = memoryEncryptionErrorMessage(problem(code), t)
    expect(message).toMatch(expected)
    expect(message).not.toBe("server detail")
  })

  it("uses the server's detail for invalid_request, the catch-all", () => {
    expect(
      memoryEncryptionErrorMessage(
        problem("invalid_request", "a graph id is required"),
        t
      )
    ).toBe("a graph id is required")
  })

  it("uses the server's detail for a code this client does not know yet", () => {
    expect(
      memoryEncryptionErrorMessage(problem("brand_new_code", "Do X first."), t)
    ).toBe("Do X first.")
  })

  it("does not treat an inherited property name as a known code", () => {
    expect(
      memoryEncryptionErrorMessage(problem("constructor", "Real detail."), t)
    ).toBe("Real detail.")
  })

  // The simulator (and any non-problem+json path) carries the body as payload.
  it("reads the code from an error's payload", () => {
    const err = new DittoHTTPError(400, "HTTP 400: Simulator request failed", {
      payload: { code: "bad_passphrase", detail: "wrong" },
    })
    expect(memoryEncryptionErrorMessage(err, t)).toMatch(
      /isn't your vault passphrase/
    )
  })

  // The bug this replaces: every refusal surfaced as the factory string.
  it("never shows the old opaque factory message", () => {
    const err = new DittoBackendError({
      status: 400,
      message: "invalid memory encryption request",
    })
    const message = memoryEncryptionErrorMessage(err, t)
    expect(message).not.toMatch(/invalid memory encryption request/i)
    expect(message).toMatch(/couldn't change this graph's encryption/)
  })

  // The old 403 text claimed a lack of write access, false for an editor.
  it("does not claim a lack of write access on an old-style 403", () => {
    const err = new DittoBackendError({
      status: 403,
      message: "you do not have write access to this graph",
    })
    const message = memoryEncryptionErrorMessage(err, t)
    expect(message).not.toMatch(/write access/)
    expect(message).toMatch(/Only this graph's owner/)
  })

  it("says so when the response itself could not be understood", () => {
    const message = memoryEncryptionErrorMessage(
      new ResponseValidationError("Invalid response: tier"),
      t
    )
    expect(message).toMatch(/doesn't understand/)
    expect(message).not.toMatch(/Invalid response/)
  })
})

describe("enrolBlockedMessage", () => {
  it.each([
    ["not_owner", /Only this graph's owner/],
    ["company_graph", /Only your own personal graphs can be encrypted/],
    ["shared_graph", /Only your own personal graphs can be encrypted/],
    ["feature_disabled", /isn't available on your account/],
    ["unattended_unavailable", /can't be used while you're away/],
  ])("explains %s", (reason, expected) => {
    expect(enrolBlockedMessage(reason, t)).toMatch(expected)
  })

  it("still explains a reason this client does not know", () => {
    expect(enrolBlockedMessage("some_future_reason", t)).toMatch(
      /can't be turned on for this graph right now/
    )
  })
})

describe("memoryEncryptionErrorMessage for a locked vault", () => {
  // Enrolment behind a lockout used to come back as a generic 500 ("couldn't
  // change this graph's encryption"), which a locked-out user cannot act on.
  it("says to wait or use the recovery kit, with the wait", () => {
    const err = new ProblemDetailError({
      type: "https://heyditto.ai/problems/memory-encryption/vault_locked",
      title: "Vault locked for now",
      status: 429,
      detail: "Too many wrong passphrases. Try again in 2 minutes.",
      code: "vault_locked",
      retryAfterMs: 2 * 60_000,
    })
    const ti = (key: string, params?: Record<string, string | number>) =>
      params ? key.replace("{{minutes}}", String(params.minutes)) : key
    const copy = memoryEncryptionErrorMessage(err, ti)
    expect(copy).toMatch(/Try again in 2 minutes/)
    expect(copy).toMatch(/recovery kit/)
    expect(copy).not.toMatch(/busy/)
  })
})
