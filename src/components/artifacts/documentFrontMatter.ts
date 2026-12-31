import { Node as TiptapNode } from "@tiptap/core"
import { lexer, type Token } from "marked"

/** The settings some tools keep at the top of a file, between two `---`. */
export interface FrontMatterToken {
  type: "frontMatter"
  raw: string
  /** The lines between the two marks. */
  text: string
}

const frontMatterBlock = /^---[ \t]*\n([^\n][\s\S]*?)\n---[ \t]*(?:\n+|$)/
const topSetting = /^(?:#.*\n)*[\p{L}\p{N}_"'$@][^:\n]{0,60}:(?:\s|$)/u
const markLine = /^---[ \t]*$/

const readFrontMatter = (markdown: string): FrontMatterToken | null => {
  const match = frontMatterBlock.exec(markdown)
  if (!match) return null
  const text = match[1]!
  const lines = text.split("\n")
  if (!lines[0]!.trim() || markLine.test(lines[0]!)) return null
  // A document can also start with a dividing line and have another one later.
  // With a blank line in between, only a setting right at the top, or below comments, counts.
  if (lines.includes("") && !topSetting.test(text)) return null
  return { type: "frontMatter", raw: match[0], text }
}

export const startsWithFrontMatter = (markdown: string): boolean =>
  !!readFrontMatter(markdown)

/** The blocks of a whole file. Markdown itself has no front matter. */
export function documentTokens(
  markdown: string
): Array<Token | FrontMatterToken> {
  const normalized = markdown.replace(/\r\n?/g, "\n")
  const frontMatter = readFrontMatter(normalized)
  return frontMatter
    ? [frontMatter, ...lexer(normalized.slice(frontMatter.raw.length))]
    : lexer(markdown)
}

/** Front matter as it is saved, so that it opens as front matter again. */
export function frontMatterMarkdown(text: string): string {
  const lines = text
    .replace(/^(?:[ \t]*\n)+/, "")
    .split("\n")
    // A line of its own like this would end the front matter early.
    .map((line) => (markLine.test(line) ? ` ${line}` : line))
  if (!lines.some((line) => line.trim())) return ""
  const write = (kept: string[]) => ["---", ...kept, "---"].join("\n")
  const markdown = write(lines)
  return startsWithFrontMatter(markdown)
    ? markdown
    : // A space keeps an empty line from counting as one.
      write(lines.map((line) => line || " "))
}

/** Front matter can only be the first block of a document. */
export const DocumentRoot = TiptapNode.create({
  name: "doc",
  topNode: true,
  content: "block+ | (frontMatter block*)",
})

export const FrontMatter = TiptapNode.create({
  name: "frontMatter",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  parseHTML() {
    return [
      {
        tag: "pre[data-front-matter]",
        preserveWhitespace: "full",
        priority: 60,
      },
    ]
  },
  renderHTML() {
    return [
      "pre",
      { "data-front-matter": "", spellcheck: "false" },
      ["code", 0],
    ]
  },
  addKeyboardShortcuts() {
    return {
      // Without a block below it there is nowhere else to go from here.
      ArrowDown: ({ editor }) => {
        const { $from, empty } = editor.state.selection
        return (
          empty &&
          $from.parent.type === this.type &&
          $from.parentOffset === $from.parent.content.size &&
          editor.state.doc.childCount === 1 &&
          editor.commands.exitCode()
        )
      },
    }
  },
})
