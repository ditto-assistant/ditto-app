/**
 * Text in angle brackets that is not HTML ("R&D <plan>", "Dear <name>"), kept
 * as text. Markdown reads it as a tag, and MarkdownRenderer drops every tag it
 * doesn't know, so the words would vanish. Only the opening `<` is escaped:
 * this adds no HTML, and what is left alone is sanitized as before.
 */

// Elements that hold content: markup when the text also closes them.
const PAIRED = new Set(
  (
    "a abbr address article aside audio b bdi bdo big blockquote body button " +
    "canvas caption center cite code colgroup data datalist dd del details " +
    "dfn dialog div dl dt em fieldset figcaption figure font footer form h1 " +
    "h2 h3 h4 h5 h6 head header hgroup html i iframe ins kbd label legend li " +
    "main map mark menu meter nav noscript object ol optgroup option output p " +
    "picture pre progress q rp rt ruby s samp script search section select " +
    "small span strike strong style sub summary sup svg table tbody td " +
    "template textarea tfoot th thead time title tr tt u ul var video " +
    "circle clippath defs ellipse g line lineargradient path polygon polyline " +
    "radialgradient rect stop symbol text tspan use"
  ).split(" ")
)
// Elements that never close.
const BREAKS = new Set(["br", "hr", "wbr"])
// Elements that never close and mean nothing without attributes, so a bare
// "<link>" or "<input>" is a word.
const VOID = new Set(
  "area base col embed img input link meta param source track".split(" ")
)

// A link definition: `[text]: <my file.md> "Title"`, alone on its line.
const DEFINITION =
  / {0,3}\[[^\]\n]+\]:[ \t]*(?:\n[ \t]*)?(?:<[^<>\n]*>|[^\s<]\S*)(?:(?:[ \t]+|[ \t]*\n[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/
    .source
// Definitions can't sit inside a paragraph, so the first of a run follows the
// start of the text, a blank line or a heading. Elsewhere they are plain text.
const DEFINITIONS = `^(?<=(?<![\\s\\S])|^[ \\t]*\\n|^ {0,3}#{1,6}[ \\t][^\\n]*\\n)${DEFINITION}(?:\\n${DEFINITION})*`

// Code (fenced, indented or inline) already shows its brackets, and a link
// may hold its address in them: `[text](<my file.md>)`.
const SKIPPED =
  /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))|$)|(?:^[ \t]*\n|(?<![\s\S]))(?:(?: {4}|\t)[^\n]*(?:\n|(?![\s\S])))+|(?<![\\`])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\2(?!`)|\]\(<[^<>\n]*>|\\[\s\S]/
    .source
const TAG = /<(\/?)([a-z][\w-]*)(\s[^<>]*|\/)?>/.source

export function literalTags(markdown: string): string {
  if (!markdown.includes("<")) return markdown
  const tagOrSkipped = new RegExp(`${SKIPPED}|${DEFINITIONS}|${TAG}`, "gim")
  // The names that open and close somewhere in the text, outside code.
  const opened = new Set<string>()
  const closed = new Set<string>()
  for (const [, , , slash, name] of markdown.matchAll(tagOrSkipped))
    if (name) (slash ? closed : opened).add(name.toLowerCase())

  const isMarkup = (name: string, attributes: string) => {
    if (BREAKS.has(name)) return true
    if (VOID.has(name)) return attributes.includes("=")
    return (
      PAIRED.has(name) &&
      ((opened.has(name) && closed.has(name)) || attributes.endsWith("/"))
    )
  }
  return markdown.replace(
    tagOrSkipped,
    (
      match: string,
      _fence: string | undefined,
      _ticks: string | undefined,
      _slash: string | undefined,
      name: string | undefined,
      attributes: string | undefined
    ) =>
      name === undefined || isMarkup(name.toLowerCase(), attributes ?? "")
        ? match
        : `&lt;${match.slice(1)}`
  )
}
