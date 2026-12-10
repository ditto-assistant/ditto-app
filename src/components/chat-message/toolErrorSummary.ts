export const MAX_COLLAPSED_ERROR_SUMMARY_CHARS = 120

/**
 * Produce a single-line, length-bounded error summary for collapsed tool call
 * rows. Extracts the first non-empty line, collapses whitespace, and appends an
 * ellipsis when the text is truncated or spans additional lines.
 */
export function formatCollapsedErrorSummary(
  text: string,
  maxChars = MAX_COLLAPSED_ERROR_SUMMARY_CHARS
): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line.length > 0)
  if (lines.length === 0) return ""

  if (maxChars <= 0) return ""
  const firstLine = lines[0]
  const hasMoreLines = lines.length > 1
  if (firstLine.length > maxChars) {
    return maxChars === 1
      ? "…"
      : `${firstLine.slice(0, maxChars - 1).trimEnd()}…`
  }
  if (hasMoreLines) {
    if (firstLine.endsWith("…")) return firstLine
    if (firstLine.length === maxChars) {
      return maxChars === 1
        ? "…"
        : `${firstLine.slice(0, maxChars - 1).trimEnd()}…`
    }
    return `${firstLine}…`
  }
  return firstLine
}
