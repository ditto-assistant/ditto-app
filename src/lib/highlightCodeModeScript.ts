import { javascriptLanguage } from "@codemirror/lang-javascript"
import { jsonLanguage } from "@codemirror/lang-json"
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight"

// Reuse the parser and theme tokens already used by CodeModeEditor, without
// creating an EditorView or generating/interpreting any HTML.
const highlighter = tagHighlighter([
  { tag: tags.keyword, class: "text-[var(--cm-keyword)]" },
  { tag: [tags.string, tags.regexp], class: "text-[var(--cm-string)]" },
  {
    tag: [tags.number, tags.bool, tags.null],
    class: "text-[var(--cm-number)]",
  },
  { tag: tags.comment, class: "text-[var(--cm-comment)] italic" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    class: "text-[var(--cm-function)]",
  },
  { tag: tags.propertyName, class: "text-[var(--cm-property)]" },
  {
    tag: [tags.operator, tags.punctuation],
    class: "text-[var(--cm-operator)]",
  },
])

export interface CodeModeToken {
  text: string
  className?: string
}

function highlightWithParser(
  source: string,
  parser: typeof javascriptLanguage.parser
): CodeModeToken[] {
  const plain = [{ text: source }]
  if (!source.trim() || source.length > 64 * 1024) return plain
  try {
    const tree = parser.parse(source)
    let invalid = false
    tree.iterate({
      enter: (node) => {
        if (node.type.isError) invalid = true
      },
    })
    if (invalid) return plain
    const tokens: CodeModeToken[] = []
    let offset = 0
    const maxTokens = 2048
    highlightTree(tree, highlighter, (from, to, className) => {
      // Bound the rendered span count independently of source length.
      if (tokens.length > maxTokens) return
      if (from > offset) tokens.push({ text: source.slice(offset, from) })
      tokens.push({ text: source.slice(from, to), className })
      offset = to
    })
    if (offset < source.length) tokens.push({ text: source.slice(offset) })
    return tokens.length > maxTokens ? plain : tokens
  } catch {
    return plain
  }
}

export function highlightCodeModeScript(source: string): CodeModeToken[] {
  return highlightWithParser(source, javascriptLanguage.parser)
}

export function highlightJsonOutput(source: string): CodeModeToken[] {
  return highlightWithParser(source, jsonLanguage.parser)
}
