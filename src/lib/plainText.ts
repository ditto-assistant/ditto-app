import { MATH_SPAN, texToText } from "@/lib/mathText"

/**
 * Markdown as one short line of plain words: code fences dropped (closed or
 * cut off), links reduced to their text, quote marks, rules, headings,
 * bullets and emphasis marks removed, TeX math read as plain text
 * (`$$\frac{1}{3}$$` is "1/3"), whitespace collapsed, cut on a word at `max`.
 * For places that show a preview of a result (a step row, a toast) rather
 * than the result itself.
 */
export function plainText(markdown: string, max = 140): string {
  // Math is set aside before the markdown passes, which would otherwise eat
  // its `_` subscripts and `*` products, and read back as text at the end.
  const math: string[] = []
  const plain = markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(MATH_SPAN, (_, display, bracket, paren, inline) => {
      math.push(texToText(display ?? bracket ?? paren ?? inline ?? ""))
      return `\uE000${math.length - 1}\uE001`
    })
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
    .replace(/\uE000(\d+)\uE001/g, (_, i: string) => math[Number(i)] ?? "")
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
