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
      if (id && artifactIds.has(id)) return token.text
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
