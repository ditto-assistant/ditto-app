/** Longer pastes are documents, not lists. */
const MAX_ITEMS = 100

const BULLET = /^[-*+•◦▪‣–]\s+/
const CHECKBOX = /^\[[ xX]?\]\s+/
const NUMBER = /^\d{1,3}[.)](?:\s+|$)/

/**
 * The items of a list pasted into a one-line field, without their bullets,
 * checkboxes or numbers. Undefined when the text isn't two lines or more.
 */
export function pastedList(text: string): string[] | undefined {
  const lines = text
    .split(/[\r\n\u2028\u2029]+/)
    .map((line) => line.trim().replace(BULLET, "").replace(CHECKBOX, "").trim())
    .filter((line) => /[\p{L}\p{N}\p{S}]/u.test(line))
  // "2. floor" alone is a title; on every line, it is numbering.
  const items = lines.every((line) => NUMBER.test(line))
    ? lines.map((line) => line.replace(NUMBER, "")).filter(Boolean)
    : lines
  return items.length > 1 && items.length <= MAX_ITEMS ? items : undefined
}
