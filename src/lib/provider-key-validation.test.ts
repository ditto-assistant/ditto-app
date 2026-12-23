import { describe, expect, it } from "vitest"
import { validateProviderAPIKeyDraft } from "./provider-key-validation"

describe("validateProviderAPIKeyDraft", () => {
  it("allows Google AI Studio key shapes used by AI Studio", () => {
    const aqKey = [
      "AQ.TestGoogleAIStudioKey",
      "_0123456789abcdefghijklmnopqrstuvwxyz",
    ].join("")

    expect(validateProviderAPIKeyDraft("google-ai", aqKey)).toBeNull()
    expect(
      validateProviderAPIKeyDraft(
        "google-ai",
        "AIzaSyAValidLookingGoogleAIStudioKey000000"
      )
    ).toBeNull()
  })

  it("rejects malformed Google AI Studio keys", () => {
    expect(validateProviderAPIKeyDraft("google-ai", "short")).toBe(
      "Paste a valid Google AI Studio API key."
    )
    expect(validateProviderAPIKeyDraft("google-ai", "valid prefix key")).toBe(
      "API keys cannot contain spaces or line breaks."
    )
  })

  it("leaves non-Google provider format validation to the backend", () => {
    expect(validateProviderAPIKeyDraft("openrouter", "short")).toBeNull()
  })
})
