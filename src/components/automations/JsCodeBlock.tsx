import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { javascript } from "@codemirror/lang-javascript"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { Component, onCleanup, onSettled } from "solid-js"

const theme = EditorView.theme({
  "&": {
    fontSize: "11px",
    backgroundColor: "transparent",
    color: "var(--foreground)",
  },
  ".cm-content": {
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    padding: "0",
  },
  ".cm-line": { padding: "0" },
  ".cm-scroller": { lineHeight: "1.7" },
  "&.cm-focused": { outline: "none" },
})

// Use the same theme-aware roles as CodeModeEditor. CodeMirror's default
// highlighter assumes a light background and obscures these docs in dark mode.
const codeHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--cm-keyword)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--cm-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--cm-number)" },
  {
    tag: tags.comment,
    color: "var(--cm-comment)",
    fontStyle: "italic",
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: "var(--cm-function)",
  },
  { tag: tags.propertyName, color: "var(--cm-property)" },
  {
    tag: [tags.operator, tags.punctuation, tags.separator],
    color: "var(--cm-operator)",
  },
])

/**
 * JsCodeBlock renders a static, read-only JavaScript snippet with CodeMirror
 * syntax highlighting — used for the documentation examples so they read like
 * real code, matching the editor's highlighting.
 */
export const JsCodeBlock: Component<{ code: string }> = (props) => {
  let host: HTMLDivElement | undefined
  let view: EditorView | undefined

  onSettled(() => {
    if (!host) return
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.code,
        extensions: [
          javascript(),
          syntaxHighlighting(codeHighlight),
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
          theme,
        ],
      }),
    })
  })

  onCleanup(() => view?.destroy())

  return (
    <div
      ref={(el) => (host = el)}
      class="overflow-x-auto rounded-md border border-border bg-background/70 p-3 text-foreground"
    />
  )
}

export default JsCodeBlock
