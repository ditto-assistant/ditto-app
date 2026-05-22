import { describe, expect, it } from "vitest"
import {
  getDefaultAPIBaseURL,
  getShareBaseURL,
  isDevAPIBaseSelectionEnabled,
  normalizeDevAPIBaseURL,
  readDevAPIBaseURLFromSearch,
  resolveShareURL,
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
    expect(normalizeDevAPIBaseURL("staging-api-8")).toBe(
      "https://staging-api-8.heyditto.ai"
    )
    expect(
      normalizeDevAPIBaseURL("https://staging-api-5.heyditto.ai/path")
    ).toBe("https://staging-api-5.heyditto.ai")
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
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api-8")).toBe(
      "https://staging-api-8.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?apiBase=prod")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("uses staging API 4 as the built development default but preserves local vite dev server default", () => {
    expect(getDefaultAPIBaseURL("development", false)).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(getDefaultAPIBaseURL("development", true)).toBe(
      "http://localhost:3400"
    )
  })

  it("uses staging API 4 as the staging build default", () => {
    expect(getDefaultAPIBaseURL("staging")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("default")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
  })

  it("maps API backend selections to matching share hosts", () => {
    expect(getShareBaseURL("https://staging-api.heyditto.ai")).toBe(
      "https://staging-share.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-2.heyditto.ai")).toBe(
      "https://staging-share-2.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-3.heyditto.ai")).toBe(
      "https://staging-share-3.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-4.heyditto.ai")).toBe(
      "https://staging-share-4.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-5.heyditto.ai")).toBe(
      "https://staging-share-5.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-8.heyditto.ai")).toBe(
      "https://staging-share-8.heyditto.ai"
    )
    expect(getShareBaseURL("https://api.heyditto.ai")).toBe(
      "https://share.heyditto.ai"
    )
  })

  it("rewrites artifact share URLs to the selected share host", () => {
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/share-123",
        "",
        "https://staging-api-3.heyditto.ai"
      )
    ).toBe("https://staging-share-3.heyditto.ai/s/share-123")
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/ignored",
        "share-456",
        "https://staging-api-8.heyditto.ai"
      )
    ).toBe("https://staging-share-8.heyditto.ai/s/share-456")
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/share-789",
        "share-789",
        "http://localhost:3400"
      )
    ).toBe("https://staging-share.heyditto.ai/s/share-789")
  })

  it("rewrites artifact share URLs to staging share 4 for staging API 4 previews", () => {
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/share-1404",
        "share-1404",
        "https://staging-api-4.heyditto.ai"
      )
    ).toBe("https://staging-share-4.heyditto.ai/s/share-1404")
  })
})
