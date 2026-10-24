import { describe, expect, it } from "vitest"
import {
  AuthRequiredError,
  DittoBackendError,
  getErrorCode,
  isConnectorSendRejected,
  isProviderKeyUndecryptableError,
  isUsageAccessError,
  ProblemDetailError,
} from "./errors"

describe("isConnectorSendRejected", () => {
  const payload = {
    status: 422,
    message: "Nothing was sent. Try again.",
    code: "connector_send_rejected",
    action: "fix_input",
    params: { actionId: "exact-action", sessionId: "exact-session" },
  }
  it("requires the exact typed rejection proof", () => {
    expect(
      isConnectorSendRejected(
        new DittoBackendError(payload),
        "exact-action",
        "exact-session"
      )
    ).toBe(true)
  })
  it.each([
    { status: 500 },
    { code: "connector_operation_failed" },
    { action: "retry" },
    { params: undefined },
    { params: [] },
    { params: { actionId: "other", sessionId: "exact-session" } },
    { params: { actionId: "exact-action", sessionId: "other" } },
    { params: { actionId: 1, sessionId: "exact-session" } },
  ])("rejects mismatched proof %j", (change) => {
    expect(
      isConnectorSendRejected(
        new DittoBackendError({ ...payload, ...change } as never),
        "exact-action",
        "exact-session"
      )
    ).toBe(false)
  })
  it("does not accept message text, loose objects or a nested cause as proof", () => {
    for (const error of [
      new Error(payload.message),
      payload,
      new Error("outer", { cause: new DittoBackendError(payload) }),
    ])
      expect(
        isConnectorSendRejected(error, "exact-action", "exact-session")
      ).toBe(false)
  })
})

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
