import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { javascript } from "@codemirror/lang-javascript"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Component, onCleanup, onMount } from "solid-js"

const theme = EditorView.theme({
  "&": { fontSize: "11px", backgroundColor: "transparent" },
  ".cm-content": {
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    padding: "0",
  },
  ".cm-line": { padding: "0" },
  ".cm-scroller": { lineHeight: "1.7" },
  "&.cm-focused": { outline: "none" },
})

/**
 * JsCodeBlock renders a static, read-only JavaScript snippet with CodeMirror
 * syntax highlighting — used for the documentation examples so they read like
 * real code, matching the editor's highlighting.
 */
export const JsCodeBlock: Component<{ code: string }> = (props) => {
  let host: HTMLDivElement | undefined
  let view: EditorView | undefined

  onMount(() => {
    if (!host) return
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.code,
        extensions: [
          javascript(),
          syntaxHighlighting(defaultHighlightStyle),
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
