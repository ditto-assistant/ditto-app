import { MATH_SPAN, texToText } from "@/lib/mathText"

/**
 * Markdown as one short line of plain words: code fences dropped (closed or
 * cut off), links reduced to their text, quote marks, rules, headings,
 * bullets and emphasis marks removed, TeX math read as plain text
 * (`$$\frac{1}{3}$$` is "1/3"), whitespace collapsed, cut on a word at `max`.
 * For places that show a preview of a result (a step row, a toast) rather
 * than the result itself.
 */
/** `\[` and `\(` are also Markdown escapes: `\[note\]` is a literal bracket. */
const LOOKS_LIKE_TEX = /[\\^_=<>+]|\d/

/**
 * A private-use character the text does not contain, to mark set-aside spans,
 * or null when it contains every one of them (then nothing is set aside).
 */
function unusedMark(text: string): string | null {
  for (let code = 0xe000; code <= 0xf8ff; code++) {
    const mark = String.fromCharCode(code)
    if (!text.includes(mark)) return mark
  }
  return null
}

/** Headings without closing punctuation, which introduce what follows them. */
const OPEN_HEADING =
  /^([ \t]{0,3}#{1,6}[ \t]+.*?[^\s.!?:;,…。！？：；，、])(?:[ \t]+#+)?[ \t]*$/gm

const TABLE_RULE = /^(?=.*-)[\s|:-]+$/

const ENDS_IN_PUNCTUATION = /[.!?:;,…。！？：；，、]$/

/**
 * Lines as one, each kept apart from the next: a line break is where one value
 * ends and the next begins. The same separator as the server's finished
 * notices (backend `previewtext.Notice`).
 */
function joinLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !TABLE_RULE.test(line))
    .reduce(
      (all, line) =>
        !all
          ? line
          : `${all}${ENDS_IN_PUNCTUATION.test(all) ? " " : " · "}${line}`,
      ""
    )
    .replace(/:$/, "")
}

/** `plainText` for a result laid out on several lines, with " · " between. */
export function plainTextLines(markdown: string, max = 140): string {
  return toPlainText(markdown.replace(OPEN_HEADING, "$1:"), max, joinLines)
}

export function plainText(markdown: string, max = 140): string {
  return toPlainText(markdown, max, (text) => text)
}

function toPlainText(
  markdown: string,
  max: number,
  join: (text: string) => string
): string {
  // Inline code and math are set aside before the markdown passes, which
  // would otherwise eat a formula's `_` subscripts and `*` products or turn
  // `$x$` inside code into math, and are read back at the end. The marker is
  // a character the input does not contain, so no user text can collide.
  const mark = unusedMark(markdown)
  const kept: string[] = []
  const keep = (text: string) => {
    kept.push(text)
    return `${mark}${kept.length - 1}${mark}`
  }
  const withoutFences = markdown.replace(/```[\s\S]*?(?:```|$)/g, " ")
  const flat = (
    mark === null
      ? withoutFences
      : withoutFences
          .replace(/`([^`\n]+)`/g, (_, code: string) => keep(code))
          .replace(MATH_SPAN, (span, display, bracket, paren, inline) => {
            const tex: string = display ?? bracket ?? paren ?? inline ?? ""
            if ((bracket ?? paren) !== undefined && !LOOKS_LIKE_TEX.test(tex))
              return span
            return keep(texToText(tex))
          })
  )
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
    // A lone `*` or `~` between spaces is not a mark in Markdown either: it is
    // part of the words ("Unexpected token * (line 2)", "5 * 3").
    .replace(/[*`~]+/g, (marks, at: number, line: string) =>
      (marks === "*" || marks === "~") &&
      /\s/.test(line[at - 1] ?? "") &&
      /^(?:\s|$)/.test(line.slice(at + 1, at + 2))
        ? marks
        : ""
    )
    // Underscores only where they mark emphasis, at the edge of a word: the
    // ones inside a name (my_var_name) are part of it.
    .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")
  const plain = join(flat)
    .replace(
      mark === null ? /(?!)/g : new RegExp(`${mark}(\\d+)${mark}`, "g"),
      (_, i: string) => kept[Number(i)] ?? ""
    )
    .replace(/\s+/g, " ")
    .trim()
  if (plain.length <= max) return plain
  let cut = plain.slice(0, max)
  // Never end on half of a character (an emoji is two code units).
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  const space = cut.lastIndexOf(" ")
  const whole = space > max * 0.6 ? cut.slice(0, space) : cut
  // Nor on a separator with nothing after it.
  return `${whole.replace(/[\s·]+$/, "")}…`
}
