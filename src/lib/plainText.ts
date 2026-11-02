/**
 * Markdown as one short line of plain words: code fences dropped (closed or
 * cut off), links reduced to their text, quote marks, rules, headings,
 * bullets and emphasis marks removed, whitespace collapsed, cut on a word at
 * `max`. For places that show a preview of a result (a step row, a toast)
 * rather than the result itself.
 */
export function plainText(markdown: string, max = 140): string {
  const plain = markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    // A link's destination may hold one pair of parentheses (a wiki URL).
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, "")
    // Thematic breaks and the underline of a setext heading.
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "")
    .replace(/^[ \t]*=+[ \t]*$/gm, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    // A heading mark left mid-line by text that was flattened before it got
    // here ("…each night. ### Shopping list"): only after the end of a
    // sentence, so a "#" in the middle of one stays.
    .replace(/(^|[.!?:]\s)#{1,6}\s+/g, "$1")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/[*`~]+/g, "")
    // Underscores only where they mark emphasis, at the edge of a word: the
    // ones inside a name (my_var_name) are part of it.
    .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")
    .replace(/\s+/g, " ")
    .trim()
  if (plain.length <= max) return plain
  let cut = plain.slice(0, max)
  // Never end on half of a character (an emoji is two code units).
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  const space = cut.lastIndexOf(" ")
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}
