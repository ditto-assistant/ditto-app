import { describe, expect, it } from "vitest"
import {
  AuthRequiredError,
  DittoBackendError,
  getBackendMessage,
  getErrorCode,
  isProviderKeyUndecryptableError,
  isUsageAccessError,
  ProblemDetailError,
} from "./errors"

describe("getErrorCode", () => {
  it("reads a typed backend error code", () => {
    expect(
      getErrorCode(
        new DittoBackendError({
          status: 409,
          message: "receipt belongs to another account",
          code: "revenuecat_ownership_conflict",
        })
      )
    ).toBe("revenuecat_ownership_conflict")
  })

  it("reads an RFC problem extension code", () => {
    expect(
      getErrorCode(
        new ProblemDetailError({
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "receipt belongs to another account",
          code: "revenuecat_ownership_conflict",
        })
      )
    ).toBe("revenuecat_ownership_conflict")
  })
})

describe("getBackendMessage", () => {
  it("returns the server's sentence without the HTTP prefix", () => {
    // error.message is "HTTP 400: …", which is fine in a log and wrong under a
    // form field. This is the part the endpoint wrote to be read.
    const error = new DittoBackendError({
      status: 400,
      code: "wildcard_over_public_suffix",
      message: '"*.com" would match every site under "com"; name a domain',
    })
    expect(error.message).toContain("HTTP 400")
    expect(getBackendMessage(error)).toBe(
      '"*.com" would match every site under "com"; name a domain'
    )
  })

  it("reads an RFC problem detail", () => {
    expect(
      getBackendMessage(
        new ProblemDetailError({
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "receipt belongs to another account",
        })
      )
    ).toBe("receipt belongs to another account")
  })

  it("gives nothing for an error that carries no body", () => {
    // So a caller falls back to its own wording instead of rendering a blank.
    expect(getBackendMessage(new Error("network down"))).toBeUndefined()
    expect(getBackendMessage(new AuthRequiredError())).toBeUndefined()
  })
})

describe("isUsageAccessError", () => {
  it("recognizes OpenRouter's missing billing user response", () => {
    expect(
      isUsageAccessError(
        new Error(
          'stream error: POST "https://openrouter.ai/api/v1/chat/completions": 401 Unauthorized {"message":"User not found.","code":401}'
        )
      )
    ).toBe(true)
  })

  it("does not treat an ordinary authentication failure as a usage error", () => {
    expect(isUsageAccessError(new AuthRequiredError())).toBe(false)
  })
})

describe("isProviderKeyUndecryptableError", () => {
  it("recognizes the actionable provider-key recovery response", () => {
    expect(
      isProviderKeyUndecryptableError(
        new DittoBackendError({
          status: 422,
          message:
            "saved provider key could not be decrypted — please re-enter it in Settings → Usage",
        })
      )
    ).toBe(true)
  })

  it("does not classify unrelated validation errors", () => {
    expect(
      isProviderKeyUndecryptableError(
        new DittoBackendError({ status: 422, message: "invalid model" })
      )
    ).toBe(false)
  })
})
