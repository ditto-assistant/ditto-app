package ai.omniaura.ditto.wear

private val CODE_BLOCK = Regex("```.*?(```|$)", RegexOption.DOT_MATCHES_ALL)
private val IMAGE = Regex("!\\[[^\\]]*]\\([^)]*\\)")
private val LINK = Regex("\\[([^\\]]+)]\\([^)]*\\)")
private val LINE_MARKER = Regex("(?m)^\\s*(?:#{1,6}|>|[-*+])\\s+")
private val EMPHASIS = Regex("\\*\\*|__|`|~~")
private val ITALIC = Regex("(?<![\\w*])\\*(?=\\S)(.+?)(?<=\\S)\\*(?![\\w*])")
private val BLANK_LINES = Regex("\n{3,}")

/** The watch shows plain text, so Markdown syntax is removed. */
fun plainText(markdown: String): String = markdown
    .replace(CODE_BLOCK, "")
    .replace(IMAGE, "")
    .replace(LINK, "$1")
    .replace(LINE_MARKER, "")
    .replace(EMPHASIS, "")
    .replace(ITALIC, "$1")
    .replace(BLANK_LINES, "\n\n")
    .trim()
