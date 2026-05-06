import { describe, expect, it } from "vitest"
import {
  getDefaultAPIBaseURL,
  isDevAPIBaseSelectionEnabled,
  normalizeDevAPIBaseURL,
  readDevAPIBaseURLFromSearch,
} from "./apiBase"

describe("apiBase", () => {
  it("enables the selector only for staging and development modes", () => {
    expect(isDevAPIBaseSelectionEnabled("staging")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("development")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("production")).toBe(false)
    expect(isDevAPIBaseSelectionEnabled("simulator")).toBe(false)
  })

  it("normalizes supported API aliases", () => {
    expect(normalizeDevAPIBaseURL("staging-api")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-2")).toBe(
      "https://staging-api-2.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-3.heyditto.ai")).toBe(
      "https://staging-api-3.heyditto.ai"
    )
    expect(
      normalizeDevAPIBaseURL("https://staging-api-4.heyditto.ai/path")
    ).toBe("https://staging-api-4.heyditto.ai")
    expect(normalizeDevAPIBaseURL("prod")).toBe("https://api.heyditto.ai")
    expect(normalizeDevAPIBaseURL("production")).toBe("https://api.heyditto.ai")
    expect(normalizeDevAPIBaseURL("https://api.heyditto.ai/path")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("rejects unsupported API hosts", () => {
    expect(normalizeDevAPIBaseURL("https://example.com")).toBeNull()
    expect(normalizeDevAPIBaseURL("localhost:3400")).toBeNull()
  })

  it("reads supported query parameter names", () => {
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api-2")).toBe(
      "https://staging-api-2.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?dittoApiBase=staging-api-3")).toBe(
      "https://staging-api-3.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?stagingApi=staging-api-4")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?apiBase=prod")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("uses staging as the built development default but preserves local vite dev server default", () => {
    expect(getDefaultAPIBaseURL("development", false)).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(getDefaultAPIBaseURL("development", true)).toBe(
      "http://localhost:3400"
    )
  })
})
