import { marked, type Token } from "marked"
import { parseDittoLink } from "./ditto-links"
import { artifactMentionId } from "./contextMentions"

/** Remove repeated artifact affordances without rewriting Markdown code. */
export function removeDuplicateArtifactLinks(
  content: string,
  artifactIds: Set<string>
): string {
  const rewrite = (token: Token): string => {
    if (
      token.type === "code" ||
      token.type === "codespan" ||
      token.type === "image"
    )
      return token.raw
    if (token.type === "link") {
      const link = parseDittoLink(token.href)
      const mention = token.href.match(/^ditto-context:\/\/artifact\/(.+)$/i)
      const id =
        link?.kind === "artifact"
          ? link.id
          : mention
            ? artifactMentionId(mention[1])
            : null
      if (id && artifactIds.has(id))
        return /^<[^>]+>$/.test(token.raw) ? "" : token.text
    }
    if (token.type === "table") {
      // Inline-lex the original table source, retaining pipes, alignment and
      // whitespace. Table cells keep tokens outside the generic `tokens` field.
      return marked.Lexer.lexInline(token.raw).map(rewrite).join("")
    }
    if (token.type === "blockquote") {
      // Child raw strings omit quote prefixes. Rewrite the dequoted body as
      // blocks (so fenced code stays code), then put each original prefix back.
      const lines = token.raw.split("\n")
      const prefixes = lines.map(
        (line) => line.match(/^ {0,3}>[ \t]?/)?.[0] ?? ""
      )
      const body = lines
        .map((line, index) => line.slice(prefixes[index].length))
        .join("\n")
      const rewritten = marked.lexer(body).map(rewrite).join("")
      if (rewritten === body) return token.raw
      return rewritten
        .split("\n")
        .map((line, index) => (prefixes[index] ?? "> ") + line)
        .join("\n")
    }
    const descendants =
      "tokens" in token
        ? token.tokens
        : token.type === "list"
          ? token.items
          : undefined
    if (!descendants) return token.raw
    let offset = 0
    let result = ""
    for (const child of descendants) {
      const index = token.raw.indexOf(child.raw, offset)
      if (index < 0) continue
      result += token.raw.slice(offset, index) + rewrite(child)
      offset = index + child.raw.length
    }
    return result + token.raw.slice(offset)
  }
  return marked.lexer(content).map(rewrite).join("")
}
