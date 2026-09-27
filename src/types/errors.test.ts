import { describe, expect, it } from "vitest"
import {
  AuthRequiredError,
  DittoBackendError,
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
