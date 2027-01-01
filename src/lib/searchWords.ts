/**
 * Lowercases and drops accents, like the file search on the server: only the
 * combining marks U+0300 to U+036F go. Marks outside that range, such as Indic
 * vowel signs, are letters to their readers.
 */
const foldSearchText = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()

/**
 * Whether text holds every typed word, in any order. Case, accents and extra
 * spaces don't matter. An empty query matches everything.
 */
export function matchesSearchWords(text: string, query: string): boolean {
  const words = foldSearchText(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const folded = foldSearchText(text)
  return words.every((word) => folded.includes(word))
}
