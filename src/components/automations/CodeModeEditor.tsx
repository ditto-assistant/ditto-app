import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete"
import { javascript, javascriptLanguage } from "@codemirror/lang-javascript"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { Compartment, EditorState } from "@codemirror/state"
import { EditorView, keymap, placeholder } from "@codemirror/view"
import { indentWithTab } from "@codemirror/commands"
import { tags } from "@lezer/highlight"
import { basicSetup } from "codemirror"
import {
  Component,
  createEffect,
  createSignal,
  onSettled,
  untrack,
} from "solid-js"
import type { AutomationTool, JSONSchema } from "@/api/automations"
import { msg, useT } from "@/i18n"
import { ghostText, type GhostTextFetcher } from "./ghostText"

type TranslateFn = ReturnType<typeof useT>

// JS globals that exist in the Code Mode goja sandbox (the dangerous ones —
// fetch/Promise/setTimeout/require/process — are deleted and intentionally
// absent from autocomplete).
const SANDBOX_GLOBALS: Completion[] = [
  { label: "tools", type: "namespace", detail: msg("tool bindings") },
  { label: "mcp", type: "namespace", detail: msg("alias of tools") },
  { label: "console", type: "namespace" },
  { label: "JSON", type: "namespace" },
  { label: "Math", type: "namespace" },
  { label: "Object", type: "class" },
  { label: "Array", type: "class" },
  { label: "String", type: "class" },
  { label: "Number", type: "class" },
  { label: "Date", type: "class" },
  { label: "return ", type: "keyword", detail: msg("set the run's output") },
  { label: "const ", type: "keyword" },
  { label: "let ", type: "keyword" },
]
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"]
const JSON_METHODS = ["stringify", "parse"]
const MATH_METHODS = ["round", "floor", "ceil", "min", "max", "abs", "random"]

// applyCall inserts `name(` and places the cursor inside the parens.
const applyCall =
  (name: string) =>
  (view: EditorView, _c: Completion, from: number, to: number) => {
    const insert = `${name}(`
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
    })
  }

// signature renders a one-line call signature from a tool's JSON Schema.
function signature(name: string, schema?: JSONSchema): string {
  const props = schema?.properties
  if (!props || !Object.keys(props).length) return `${name}()`
  const required = new Set(schema?.required ?? [])
  const params = Object.entries(props)
    .map(([k, p]) => `${k}${required.has(k) ? "" : "?"}: ${schemaType(p)}`)
    .join(", ")
  return `${name}({ ${params} })`
}
function schemaType(p: JSONSchema): string {
  const t = Array.isArray(p.type) ? p.type.join("|") : p.type
  if (t === "array") return `${schemaType(p.items ?? {})}[]`
  return t || "any"
}

interface ParamRow {
  name: string
  type: string
  required: boolean
  description?: string
}
function paramRows(schema?: JSONSchema): ParamRow[] {
  const props = schema?.properties
  if (!props) return []
  const required = new Set(schema?.required ?? [])
  return Object.entries(props).map(([name, p]) => ({
    name,
    type: schemaType(p),
    required: required.has(name),
    description: p.description,
  }))
}

interface ToolSplit {
  builtins: AutomationTool[]
  servers: Map<string, { local: string; tool: AutomationTool }[]>
}
function splitCatalog(catalog: AutomationTool[]): ToolSplit {
  const builtins: AutomationTool[] = []
  const servers = new Map<string, { local: string; tool: AutomationTool }[]>()
  for (const t of catalog) {
    const i = t.name.indexOf("__")
    if (i < 0) {
      builtins.push(t)
      continue
    }
    const server = t.name.slice(0, i)
    const local = t.name.slice(i + 2)
    const arr = servers.get(server) ?? []
    arr.push({ local, tool: t })
    servers.set(server, arr)
  }
  return { builtins, servers }
}

function toolCompletion(
  local: string,
  t: AutomationTool,
  tr: TranslateFn
): Completion {
  return {
    label: local,
    type: "function",
    detail: t.group,
    info: () => {
      const el = document.createElement("div")
      el.className = "cm-tool-info"

      const sig = document.createElement("div")
      sig.style.fontWeight = "600"
      sig.style.fontFamily = "ui-monospace, monospace"
      sig.textContent = signature(local, t.parameters)
      el.appendChild(sig)

      if (t.description) {
        const d = document.createElement("div")
        d.style.margin = "4px 0"
        d.textContent = t.description
        el.appendChild(d)
      }

      // Document each input: name, type, required, and its description.
      const rows = paramRows(t.parameters)
      if (rows.length) {
        const header = document.createElement("div")
        header.style.marginTop = "4px"
        header.style.opacity = "0.7"
        header.textContent = tr(msg("Inputs:"))
        el.appendChild(header)

        const ul = document.createElement("ul")
        ul.style.margin = "2px 0 0"
        ul.style.paddingLeft = "14px"
        for (const p of rows) {
          const li = document.createElement("li")
          const code = document.createElement("code")
          code.textContent = p.name
          li.appendChild(code)
          li.appendChild(
            document.createTextNode(
              `: ${p.type}${p.required ? ` (${tr(msg("required"))})` : ""}`
            )
          )
          if (p.description) {
            const d = document.createElement("div")
            d.style.opacity = "0.8"
            d.textContent = p.description
            li.appendChild(d)
          }
          ul.appendChild(li)
        }
        el.appendChild(ul)
      }

      if (t.returns) {
        const r = document.createElement("div")
        r.style.marginTop = "4px"
        const label = document.createElement("span")
        label.style.opacity = "0.7"
        label.textContent = tr(msg("Returns:")) + " "
        r.appendChild(label)
        r.appendChild(document.createTextNode(t.returns))
        el.appendChild(r)
      }
      return el
    },
    apply: applyCall(local),
  }
}

// codeModeCompletions is the autocomplete source: it understands `tools.<x>`,
// `tools.<server>.<x>`, `console.`, `JSON.`, `Math.`, and top-level globals.
function codeModeCompletions(catalog: AutomationTool[], tr: TranslateFn) {
  const { builtins, servers } = splitCatalog(catalog)
  const globals = SANDBOX_GLOBALS.map((o) =>
    o.detail ? { ...o, detail: tr(o.detail) } : o
  )
  return (ctx: CompletionContext): CompletionResult | null => {
    const before = ctx.matchBefore(/[\w$.]*/)
    if (!before) return null
    const text = before.text
    const lastDot = text.lastIndexOf(".")

    if (lastDot >= 0) {
      const path = text.slice(0, lastDot)
      const from = before.from + lastDot + 1
      const options = memberOptions(path)
      if (!options) return null
      return { from, options, validFor: /^[\w$]*$/ }
    }

    if (!before.text && !ctx.explicit) return null
    return { from: before.from, options: globals, validFor: /^[\w$]*$/ }
  }

  function memberOptions(path: string): Completion[] | null {
    if (path === "tools" || path === "mcp") {
      const opts: Completion[] = builtins.map((t) =>
        toolCompletion(t.name, t, tr)
      )
      for (const server of servers.keys()) {
        opts.push({
          label: server,
          type: "namespace",
          detail: tr(msg("MCP server")),
        })
      }
      opts.push({
        label: "call",
        type: "method",
        detail: 'call("server__tool", args)',
        apply: applyCall("call"),
      })
      return opts
    }
    const parts = path.split(".")
    if ((parts[0] === "tools" || parts[0] === "mcp") && parts.length === 2) {
      const entries = servers.get(parts[1])
      if (!entries) return null
      return entries.map((e) => toolCompletion(e.local, e.tool, tr))
    }
    if (path === "console")
      return CONSOLE_METHODS.map((m) => ({
        label: m,
        type: "method",
        apply: applyCall(m),
      }))
    if (path === "JSON")
      return JSON_METHODS.map((m) => ({
        label: m,
        type: "method",
        apply: applyCall(m),
      }))
    if (path === "Math")
      return MATH_METHODS.map((m) => ({
        label: m,
        type: "method",
        apply: applyCall(m),
      }))
    return null
  }
}

// The app's color tokens are oklch values, so they're used directly — NOT
// wrapped in hsl() (which silently produced invalid CSS, dropping the border,
// background, and text color and leaving unreadable default-dark text on the
// dark theme). A min-height keeps the editor at ~5 lines instead of collapsing
// to one line while typing.
const editorTheme = EditorView.theme({
  "&": {
    fontSize: "13px",
    border: "1px solid var(--input)",
    borderRadius: "0.375rem",
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
  },
  ".cm-content": {
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    caretColor: "var(--foreground)",
  },
  // Minimum ~5 lines (content + gutter kept in lockstep) so the field never
  // collapses to a single line.
  ".cm-content, .cm-gutter": { minHeight: "8em" },
  ".cm-scroller": { maxHeight: "320px", lineHeight: "1.5" },
  "&.cm-focused": { outline: "2px solid var(--ring)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklch, var(--primary) 28%, transparent)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklch, var(--foreground) 5%, transparent)",
  },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
  ".cm-ghostText": {
    color: "var(--muted-foreground)",
    opacity: "0.65",
    fontStyle: "italic",
    whiteSpace: "pre",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    border: "none",
    color: "var(--muted-foreground)",
  },
})

// codeHighlight maps syntax tokens to theme-aware CSS variables (defined in
// styles/variables.css for light and dark) so highlighting stays legible and
// WCAG-accessible in both themes — the default light-oriented highlight style
// washed out on the dark background.
const codeHighlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword],
    color: "var(--cm-keyword)",
  },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--cm-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--cm-number)" },
  {
    tag: [tags.lineComment, tags.blockComment],
    color: "var(--cm-comment)",
    fontStyle: "italic",
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: "var(--cm-function)",
  },
  { tag: [tags.propertyName], color: "var(--cm-property)" },
  {
    tag: [tags.operator, tags.punctuation, tags.separator],
    color: "var(--cm-operator)",
  },
  {
    tag: [tags.variableName, tags.definition(tags.variableName)],
    color: "var(--foreground)",
  },
])

/**
 * CodeModeEditor is a CodeMirror-based script editor with autocomplete for the
 * user's Code Mode tools (tools.<name> / tools.<server>.<tool>, with parameter
 * signatures from the tools API) and the sandbox's JS globals — a Chrome
 * devtools-console-like authoring experience. Catalog changes rebuild the
 * completion source without recreating the document (cursor is preserved).
 */
export const CodeModeEditor: Component<{
  value: string
  onChange: (v: string) => void
  catalog: AutomationTool[]
  placeholder?: string
  /**
   * When provided, enables predictive inline ghost text (accepted with Tab)
   * fetched from this callback. Must be stable for the component's lifetime.
   */
  onRequestCompletion?: GhostTextFetcher
}> = (props) => {
  const t = useT()
  let host: HTMLDivElement | undefined
  const [view, setView] = createSignal<EditorView>()
  // Tracks the value we last pushed out, to ignore the echo from onChange.
  let lastEmitted = untrack(() => props.value)
  // Holds the catalog-driven completion source so it can be rebuilt when the
  // tool catalog finishes loading after mount.
  const completions = new Compartment()

  onSettled(() => {
    if (!host) return
    const editor = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.value,
        extensions: [
          basicSetup,
          javascript(),
          syntaxHighlighting(codeHighlight),
          completions.of(
            javascriptLanguage.data.of({
              autocomplete: codeModeCompletions(props.catalog, t),
            })
          ),
          autocompletion({ activateOnTyping: true }),
          // Ghost text registers its Tab/Escape keymap at the highest
          // precedence, falling through to indentWithTab when no ghost shows.
          ...(props.onRequestCompletion
            ? [ghostText(props.onRequestCompletion)]
            : []),
          keymap.of([indentWithTab]),
          placeholder(props.placeholder ?? ""),
          editorTheme,
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return
            const next = u.state.doc.toString()
            lastEmitted = next
            props.onChange(next)
          }),
        ],
      }),
    })
    setView(editor)
    return () => editor.destroy()
  })

  // Sync external value changes (templates, edit-mode load) without clobbering
  // the cursor or echoing our own edits.
  createEffect(
    () => ({ value: props.value, editor: view() }),
    ({ value, editor }) => {
      if (!editor || value === lastEmitted) return
      const current = editor.state.doc.toString()
      if (value === current) return
      editor.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      })
      lastEmitted = value
    }
  )

  // Rebuild completions when the tool catalog changes (e.g. loads after mount).
  createEffect(
    () => ({ catalog: props.catalog, editor: view() }),
    ({ catalog, editor }) => {
      if (!editor) return
      editor.dispatch({
        effects: completions.reconfigure(
          javascriptLanguage.data.of({
            autocomplete: codeModeCompletions(catalog, t),
          })
        ),
      })
    }
  )

  return <div ref={(el) => (host = el)} class="cm-codemode" />
}

export default CodeModeEditor
