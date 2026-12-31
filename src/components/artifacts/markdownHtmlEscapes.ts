// Escape-aware patterns for safe styled HTML inside editable Markdown.
//
// No regex lookbehind here or anywhere in shipped code: iOS Safari and
// WKWebView before 16.4 cannot parse a lookbehind group, and the SyntaxError
// takes the whole module down at load (DITTO-1089). A `<` is escaped when an odd run of
// backslashes precedes it, so "unescaped" is expressed either as "start of
// input or a non-backslash, then an even run" (for yes/no tests) or by
// capturing the run and checking its parity (for scans that must not consume
// the character before a tag).

const SAFE_STYLED_HTML_TAGS =
  "span|div|mark|b|strong|i|em|u|s|del|strike|br|p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|hr|a|code|pre"

/** True when the line contains an unescaped safe styled tag (raw or `&lt;`). */
export const safeStyledHtmlCandidatePattern = new RegExp(
  `(?:^|[^\\\\])(?:\\\\\\\\)*(?:<|&lt;)\\/?(?:${SAFE_STYLED_HTML_TAGS})\\b`,
  "i"
)

const safeStyledHtmlTagPattern = new RegExp(
  `(\\\\*)<(\\/)?(${SAFE_STYLED_HTML_TAGS})\\b[^>]*>`,
  "gi"
)

const notSafeStyledHtmlTagPattern = new RegExp(
  `<(?!\\/?(?:${SAFE_STYLED_HTML_TAGS})\\b[^>]*>)`,
  "gi"
)

/** Keep `<name>` and `a<b` as text beside real tags, not as dropped markup. */
export const escapeOtherHtmlTags = (html: string): string =>
  html.replace(notSafeStyledHtmlTagPattern, "&lt;")

export interface SafeStyledHtmlTag {
  /** The tag source, including the even run of backslashes before it. */
  source: string
  closing: boolean
  tagName: string
}

/** Every unescaped safe styled tag in `line`, in order. */
export function unescapedSafeStyledHtmlTags(line: string): SafeStyledHtmlTag[] {
  const tags: SafeStyledHtmlTag[] = []
  const pattern = safeStyledHtmlTagPattern
  pattern.lastIndex = 0
  for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
    const backslashes = match[1].length
    if (backslashes % 2 === 1) {
      // This `<` is escaped. Resume just after it, so a tag that starts
      // inside the skipped text is still found.
      pattern.lastIndex = match.index + backslashes + 1
      continue
    }
    tags.push({
      source: match[0],
      closing: Boolean(match[2]),
      tagName: match[3].toLowerCase(),
    })
  }
  return tags
}

/**
 * Markup the compound-Markdown fast path must leave to the source editor:
 * unescaped HTML or `&lt;` tags, tables, `ditto://` links, unescaped image
 * syntax and task-list items.
 */
export const sourceOnlyMarkdownPattern =
  /(?:^|[^\\])(?:\\\\)*<[A-Za-z/!]|&lt;[A-Za-z/!]|^\s*\||ditto:\/\/|(?:^|[^\\])(?:\\\\)*!\[|^\s*[-*+] \[([ xX])\]/m
