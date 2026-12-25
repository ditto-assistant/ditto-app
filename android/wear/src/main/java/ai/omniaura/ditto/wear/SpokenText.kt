package ai.omniaura.ditto.wear

private val CODE_BLOCK = Regex("```.*?(```|$)", RegexOption.DOT_MATCHES_ALL)
private val IMAGE = Regex("!\\[[^\\]]*]\\([^)]*\\)")
private val LINK = Regex("\\[([^\\]]+)]\\([^)]*\\)")
private val LINE_MARKER = Regex("(?m)^\\s*(?:#{1,6}|>|[-*+])\\s+")
private val EMPHASIS = Regex("\\*\\*|__|`|~~")
private val ITALIC = Regex("(?<![\\w*])\\*(?=\\S)(.+?)(?<=\\S)\\*(?![\\w*])")
private val BLANK_LINES = Regex("\n{3,}")
private val SENTENCE_END = Regex("[.!?…](?=\\s)|\n")

/** The watch shows and speaks plain text, so Markdown syntax is removed. */
fun plainText(markdown: String): String = markdown
    .replace(CODE_BLOCK, "")
    .replace(IMAGE, "")
    .replace(LINK, "$1")
    .replace(LINE_MARKER, "")
    .replace(EMPHASIS, "")
    .replace(ITALIC, "$1")
    .replace(BLANK_LINES, "\n\n")
    .trim()

/**
 * The part of [text] worth reading aloud, and whether anything was left out.
 * Cuts at the last sentence end inside [limit] so speech never stops mid-word.
 */
fun spokenPart(text: String, limit: Int = 500): Pair<String, Boolean> {
    if (text.length <= limit) return text to false
    val head = text.take(limit)
    val end = SENTENCE_END.findAll(text.take(limit + 1)).lastOrNull { it.range.last < limit }?.range?.last
        ?: head.lastIndexOf(' ').takeIf { it > 0 }?.minus(1)
        ?: (limit - 1)
    return head.take(end + 1).trim() to true
}
