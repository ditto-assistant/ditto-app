/**
 * The lowercase words of plain ASCII text, or nothing for any other text.
 * Most text is ASCII, where Unicode normalization and character classes change
 * nothing but take several times as long.
 */
export const plainWords = (text: string): string[] | undefined =>
  /^[\0-\x7f]*$/.test(text)
    ? (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    : undefined
