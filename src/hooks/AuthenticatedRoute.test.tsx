import { describe, expect, it } from "vitest"
import {
  appendAuthAPIBaseOverride,
  buildAuthGateLoginPath,
} from "@/lib/authGateLoginPath"

describe("buildAuthGateLoginPath", () => {
  it("preserves the Staging 4 backend override during signed-out redirects", () => {
    expect(
      buildAuthGateLoginPath("signed-out", "?stagingApi=staging-api-4")
    ).toBe("/login?authReason=signed-out&stagingApi=staging-api-4")
  })

  it("normalizes supported backend aliases into shareable login redirects", () => {
    expect(
      buildAuthGateLoginPath(
        "email-verification-required",
        "?apiBase=staging-4"
      )
    ).toBe(
      "/login?authReason=email-verification-required&stagingApi=staging-api-4"
    )
  })

  it("omits unsupported backend overrides from login redirects", () => {
    expect(
      buildAuthGateLoginPath("signed-out", "?stagingApi=https://example.com")
    ).toBe("/login?authReason=signed-out")
  })

  it("preserves backend overrides on post-login redirect targets", () => {
    expect(appendAuthAPIBaseOverride("/", "?stagingApi=staging-api-4")).toBe(
      "/?stagingApi=staging-api-4"
    )
    expect(
      appendAuthAPIBaseOverride(
        "/mcp/newkey?provider=openclaw",
        "?stagingApi=staging-api-4"
      )
    ).toBe("/mcp/newkey?provider=openclaw&stagingApi=staging-api-4")
  })
})
