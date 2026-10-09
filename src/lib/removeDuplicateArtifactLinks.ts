import { marked, type Token } from "marked"
import { parseDittoLink } from "./ditto-links"
import { artifactMentionId } from "./contextMentions"

/** Remove repeated artifact affordances without rewriting Markdown code. */
export function removeDuplicateArtifactLinks(
  content: string,
  artifactIds: Set<string>
): string {
  const tokens = marked.lexer(content)
  const rewriteChildren = (raw: string, children: Token[]): string => {
    let offset = 0
    let result = ""
    for (const child of children) {
      const index = raw.indexOf(child.raw, offset)
      if (index < 0) continue
      result += raw.slice(offset, index) + rewrite(child)
      offset = index + child.raw.length
    }
    return result + raw.slice(offset)
  }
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
      // Split the original rows at the same unescaped pipes as the table
      // tokenizer. Reuse resolved cell tokens so code boundaries, reference
      // definitions and inline HTML context remain exactly as parsed.
      return token.raw
        .split("\n")
        .map((row, rowIndex) => {
          const cells = rowIndex === 0 ? token.header : token.rows[rowIndex - 2]
          if (!cells) return row
          const boundaries = [-1]
          let backslashes = 0
          for (let index = 0; index < row.length; index++) {
            if (row[index] === "|" && backslashes % 2 === 0)
              boundaries.push(index)
            backslashes = row[index] === "\\" ? backslashes + 1 : 0
          }
          boundaries.push(row.length)
          let cellIndex = 0
          return boundaries
            .slice(1)
            .map((end, index) => {
              const start = boundaries[index] + 1
              const cell = row.slice(start, end)
              const edge = !cell.trim() && (index === 0 || end === row.length)
              const children = !edge ? cells[cellIndex++]?.tokens : undefined
              // Marked removes one escape from cell pipes before tokenizing.
              // Restore those escapes after a change to preserve cell boundaries.
              const normalized = cell.replace(/\\\|/g, "|")
              const rewritten = children
                ? rewriteChildren(normalized, children)
                : normalized
              const result =
                rewritten === normalized
                  ? cell
                  : rewritten.replaceAll("|", "\\|")
              return result + (end < row.length ? "|" : "")
            })
            .join("")
        })
        .join("\n")
    }
    if (token.type === "blockquote") {
      // Child raw strings omit quote prefixes. Keep their resolved references
      // and block/code context, then put each original quote prefix back.
      const lines = token.raw.split("\n")
      const prefixes = lines.map(
        (line) => line.match(/^ {0,3}>[ \t]?/)?.[0] ?? ""
      )
      const body = lines
        .map((line, index) => line.slice(prefixes[index].length))
        .join("\n")
      const rewritten = rewriteChildren(body, token.tokens ?? [])
      if (rewritten === body) return token.raw
      const rewrittenLines = rewritten.split("\n")
      if (rewrittenLines.length !== lines.length) {
        // A multiline link destination can disappear. Its original line
        // indices no longer map to the result; keep every remaining line
        // explicitly in the already-parsed quote instead of using shifted
        // lazy-continuation prefixes.
        const prefix = prefixes.find(Boolean) ?? "> "
        return rewrittenLines
          .map((line, index) =>
            index === rewrittenLines.length - 1 && !line ? "" : prefix + line
          )
          .join("\n")
      }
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
    return rewriteChildren(token.raw, descendants)
  }
  return tokens.map(rewrite).join("")
}
