import { describe, expect, it } from "vitest"
import {
  formatCollapsedErrorSummary,
  MAX_COLLAPSED_ERROR_SUMMARY_CHARS,
} from "./toolErrorSummary"

describe("formatCollapsedErrorSummary", () => {
  it("keeps short single-line errors unchanged", () => {
    expect(formatCollapsedErrorSummary("Permission denied for workspace")).toBe(
      "Permission denied for workspace"
    )
  })

  it("collapses extra whitespace and returns empty string for blank input", () => {
    expect(formatCollapsedErrorSummary("   \n\t  ")).toBe("")
    expect(formatCollapsedErrorSummary("  rate   limited\tby upstream  ")).toBe(
      "rate limited by upstream"
    )
  })

  it("truncates long single-line errors to the character budget with an ellipsis", () => {
    const longError =
      "Upstream service returned HTTP 503 while fetching calendar events for the requested time window and all automatic retries were exhausted after waiting 30 seconds"
    const summary = formatCollapsedErrorSummary(longError)

    expect(summary.length).toBeLessThanOrEqual(
      MAX_COLLAPSED_ERROR_SUMMARY_CHARS
    )
    expect(summary.endsWith("…")).toBe(true)
    expect(summary).not.toContain("30 seconds")
  })

  it("takes only the first non-empty line for multi-line errors and appends an ellipsis", () => {
    const multiline = [
      "",
      "TypeError: Cannot read properties of undefined (reading 'id')",
      "    at fetchItem (/app/src/client.ts:42:11)",
      "    at handleRequest (/app/src/handler.ts:88:5)",
    ].join("\n")

    expect(formatCollapsedErrorSummary(multiline)).toBe(
      "TypeError: Cannot read properties of undefined (reading 'id')…"
    )
  })

  it("keeps exact-limit multi-line summaries within the character budget", () => {
    const exactBoundaryLine = "a".repeat(MAX_COLLAPSED_ERROR_SUMMARY_CHARS)
    const summary = formatCollapsedErrorSummary(
      `${exactBoundaryLine}\nsecond line of stack trace`
    )

    expect(summary.length).toBeLessThanOrEqual(
      MAX_COLLAPSED_ERROR_SUMMARY_CHARS
    )
    expect(summary.endsWith("…")).toBe(true)

    const withExistingEllipsis = `${"b".repeat(MAX_COLLAPSED_ERROR_SUMMARY_CHARS - 1)}…`
    expect(
      formatCollapsedErrorSummary(`${withExistingEllipsis}\nmore details`)
    ).toBe(withExistingEllipsis)
  })
})
