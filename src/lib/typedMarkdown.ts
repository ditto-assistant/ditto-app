import { Tokenizer, type Tokens } from "marked"

/**
 * Markdown as the message box reads it, for text a person typed. Plain
 * Markdown also styles marks inside words, so "2*3*4", "__init__.py" and
 * "src/**" would lose characters that the box showed as text.
 */

// Text that a `*` or `~~` run continues instead of opening emphasis: a word
// ("2*3"), a closed bracket ("f(x)*y") or a path ("src/**/*.ts").
const CONTINUED = /[\p{L}\p{M}\p{N}_)\]}/\\]$/u
// Scripts written without spaces between words: a mark after one of these
// letters is as likely emphasis as not, so it still opens.
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*$/u

/** Whether a `*` or `~~` run right after `before` may open emphasis. */
export function opensTypedEmphasis(before: string): boolean {
  return !CONTINUED.test(before) || UNSPACED.test(before)
}

const literal = (raw: string): Tokens.Text => ({ type: "text", raw, text: raw })

// marked ends a paragraph at an indented "# note"; the box shows it as text.
const paragraphRules = new WeakMap<RegExp, RegExp>()
const typedParagraph = (rule: RegExp) => {
  let typed = paragraphRules.get(rule)
  if (!typed) {
    typed = new RegExp(
      rule.source.replaceAll(" {0,3}#{1,6}", "#{1,6}"),
      rule.flags
    )
    paragraphRules.set(rule, typed)
  }
  return typed
}

/** marked's tokenizer with the message box's rules. Use one per lexer. */
export class TypedTextTokenizer extends Tokenizer {
  // An indent is layout here, not Markdown: the box has no indented code
  // blocks or headings, so pasted code keeps its indents and "# comments".
  override code(): undefined {
    return undefined
  }

  override heading(src: string) {
    return src.startsWith(" ") ? undefined : super.heading(src)
  }

  // "Total" over "---" is a line of text and a rule.
  override lheading(): undefined {
    return undefined
  }

  override paragraph(src: string) {
    const { block } = this.rules
    const match = typedParagraph(block.paragraph).exec(src)
    if (!match) return undefined
    const raw = match[0]
    const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw
    return {
      type: "paragraph" as const,
      raw,
      text,
      tokens: this.lexer.inline(text),
    }
  }

  // The box writes emphasis with `*` and leaves `_` as text. The whole run is
  // taken at once, or its second mark would be read as a run of its own.
  override emStrong(src: string, maskedSrc: string, prevChar = "") {
    const run = /^(?:\*+|_+)/.exec(src)?.[0]
    if (run && (run[0] === "_" || !opensTypedEmphasis(prevChar)))
      return literal(run) as unknown as Tokens.Em
    return super.emStrong(src, maskedSrc, prevChar)
  }

  override del(src: string, maskedSrc: string, prevChar = "") {
    const run = /^~+/.exec(src)?.[0]
    if (run && (run.length === 1 || !opensTypedEmphasis(prevChar)))
      return literal(run) as unknown as Tokens.Del
    return super.del(src, maskedSrc, prevChar)
  }

  // The box shows a backslash and what follows it, as in "C:\*.txt".
  override escape(src: string) {
    const token = super.escape(src)
    return token && (literal(token.raw) as unknown as Tokens.Escape)
  }
}
