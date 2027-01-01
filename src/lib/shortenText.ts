/**
 * Text cut to at most `max` characters, ending in "…" when something was left
 * out. For names and titles quoted inside a notice or dialog.
 */
export function shortenText(text: string, max: number): string {
  // Spread counts code points, so an emoji is not cut in half.
  const characters = [...text]
  if (characters.length <= max) return text
  return `${characters
    .slice(0, max - 1)
    .join("")
    .trimEnd()}…`
}
