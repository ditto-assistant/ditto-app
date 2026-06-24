import { Check, Clock, Copy, Terminal, TriangleAlert } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { cn } from "@/lib/utils"

/**
 * UI for the backend `execute_python` tool: a tasteful, theme-aware view of the
 * Python snippet the agent ran (with lightweight syntax highlighting) and its
 * sandboxed output (stdout / return value / error / timing).
 *
 * Syntax highlighting is a small, dependency-free tokenizer rather than a heavy
 * library (shiki/highlight.js): the snippets are short Python calculations, and
 * the repo ships no highlighter to reuse. Tokens render as plain Solid spans
 * (no innerHTML), so there is no XSS surface.
 */

const PY_KEYWORDS = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
  "match",
  "case",
])

const PY_CONSTANTS = new Set([
  "True",
  "False",
  "None",
  "Ellipsis",
  "NotImplemented",
])

const PY_BUILTINS = new Set([
  "abs",
  "all",
  "any",
  "ascii",
  "bin",
  "bool",
  "bytearray",
  "bytes",
  "callable",
  "chr",
  "complex",
  "dict",
  "divmod",
  "enumerate",
  "filter",
  "float",
  "format",
  "frozenset",
  "hex",
  "int",
  "isinstance",
  "issubclass",
  "iter",
  "len",
  "list",
  "map",
  "max",
  "min",
  "next",
  "oct",
  "ord",
  "pow",
  "print",
  "range",
  "repr",
  "reversed",
  "round",
  "set",
  "setattr",
  "getattr",
  "hasattr",
  "slice",
  "sorted",
  "str",
  "sum",
  "tuple",
  "type",
  "zip",
  "vars",
])

const TOKEN_CLASS: Record<string, string> = {
  comment: "italic text-muted-foreground/80",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-amber-600 dark:text-amber-400",
  keyword: "font-medium text-violet-600 dark:text-violet-400",
  constant: "text-sky-600 dark:text-sky-400",
  builtin: "text-sky-700 dark:text-sky-300",
}

type Token = { text: string; cls?: string }

// Single pass over the snippet: comments, string/triple-quoted/prefixed
// literals, numbers, and identifiers (classified into keyword/constant/builtin).
// Everything else falls through as plain text.
const TOKEN_RE =
  /(#[^\n]*)|([rbfRBFuU]{0,2}(?:'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"))|(\b\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?[jJ]?\b)|([A-Za-z_]\w*)/g

export function tokenizePython(code: string): Token[] {
  const tokens: Token[] = []
  let lastIndex = 0
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: code.slice(lastIndex, match.index) })
    }
    const [whole, comment, str, num, ident] = match
    if (comment !== undefined) {
      tokens.push({ text: whole, cls: TOKEN_CLASS.comment })
    } else if (str !== undefined) {
      tokens.push({ text: whole, cls: TOKEN_CLASS.string })
    } else if (num !== undefined) {
      tokens.push({ text: whole, cls: TOKEN_CLASS.number })
    } else if (ident !== undefined) {
      const cls = PY_KEYWORDS.has(ident)
        ? TOKEN_CLASS.keyword
        : PY_CONSTANTS.has(ident)
          ? TOKEN_CLASS.constant
          : PY_BUILTINS.has(ident)
            ? TOKEN_CLASS.builtin
            : undefined
      tokens.push({ text: whole, cls })
    }
    lastIndex = TOKEN_RE.lastIndex
  }
  if (lastIndex < code.length) {
    tokens.push({ text: code.slice(lastIndex) })
  }
  return tokens
}

const CopyButton: Component<{ value: string; label: string }> = (props) => {
  const [copied, setCopied] = createSignal(false)
  const copy = async (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(props.value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable (insecure context / denied) — silently no-op.
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={props.label}
      class="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 bg-background/70 px-2 text-xs text-muted-foreground transition-colors hover:bg-muted"
    >
      <Show when={copied()} fallback={<Copy size={13} />}>
        <Check size={13} class="text-emerald-600 dark:text-emerald-400" />
      </Show>
      {copied() ? "Copied" : "Copy"}
    </button>
  )
}

/** Theme-aware, lightly highlighted Python code block. */
export const PythonCodeBlock: Component<{
  code: string
  showCopy?: boolean
}> = (props) => {
  const tokens = createMemo(() => tokenizePython(props.code ?? ""))
  return (
    <div class="relative overflow-hidden rounded-md border border-border/70 bg-muted/40">
      <div class="flex items-center justify-between border-b border-border/60 bg-muted/50 px-2.5 py-1">
        <span class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">
          python
        </span>
        <Show when={props.showCopy !== false && props.code}>
          <CopyButton value={props.code} label="Copy Python snippet" />
        </Show>
      </div>
      <div class="overflow-x-auto p-3">
        <pre class="whitespace-pre font-mono text-xs leading-relaxed text-foreground">
          <code>
            <For each={tokens()}>
              {(token) =>
                token.cls ? (
                  <span class={token.cls}>{token.text}</span>
                ) : (
                  token.text
                )
              }
            </For>
          </code>
        </pre>
      </div>
    </div>
  )
}

export type ExecutePythonOutput = {
  stdout?: string
  result?: string
  error?: string
  timed_out?: boolean
  truncated?: boolean
  duration_ms?: number
}

/** Best-effort extraction of the `code` argument from (possibly partial,
 * still-streaming) tool-call argument JSON. */
export function extractPythonCode(argsText: string | undefined): string {
  if (!argsText) return ""
  try {
    const parsed = JSON.parse(argsText)
    if (parsed && typeof parsed.code === "string") return parsed.code
  } catch {
    // Streaming partial JSON: grab the opening of the "code" string value.
    const m = argsText.match(/"code"\s*:\s*"((?:\\.|[^"\\])*)/)
    if (m) {
      try {
        return JSON.parse(`"${m[1]}"`)
      } catch {
        return m[1]
      }
    }
  }
  return ""
}

/** Sandboxed-output card for a completed `execute_python` tool result. */
export const ExecutePythonResult: Component<{ output: ExecutePythonOutput }> = (
  props
) => {
  const hasError = createMemo(
    () => !!props.output.error || !!props.output.timed_out
  )
  const hasStdout = createMemo(() => !!props.output.stdout?.length)
  const hasResult = createMemo(
    () => props.output.result !== undefined && props.output.result !== ""
  )
  return (
    <div
      class={cn(
        "space-y-2 rounded-md border p-3",
        hasError()
          ? "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/20"
          : "border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/20"
      )}
    >
      <div class="flex items-center gap-2">
        <Show
          when={hasError()}
          fallback={
            <Terminal
              size={14}
              class="text-emerald-600 dark:text-emerald-400"
            />
          }
        >
          <TriangleAlert size={14} class="text-red-600 dark:text-red-400" />
        </Show>
        <span
          class={cn(
            "text-xs font-medium",
            hasError()
              ? "text-red-700 dark:text-red-300"
              : "text-emerald-700 dark:text-emerald-300"
          )}
        >
          {props.output.timed_out
            ? "Execution timed out"
            : hasError()
              ? "Finished with an error"
              : "Output"}
        </span>
        <Show when={typeof props.output.duration_ms === "number"}>
          <span class="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock size={11} />
            {props.output.duration_ms}ms
          </span>
        </Show>
      </div>

      <Show when={hasResult()}>
        <div class="flex items-baseline gap-2 rounded bg-background/60 px-2.5 py-1.5">
          <span class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/70">
            result
          </span>
          <code class="font-mono text-sm font-semibold text-foreground">
            {props.output.result}
          </code>
        </div>
      </Show>

      <Show when={hasStdout()}>
        <pre class="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-background/70 p-2.5 font-mono text-xs leading-relaxed text-foreground">
          {props.output.stdout}
        </pre>
      </Show>

      <Show when={props.output.error}>
        <pre class="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-background/60 p-2.5 font-mono text-xs leading-relaxed text-red-700 dark:text-red-300">
          {props.output.error}
        </pre>
      </Show>

      <Show when={props.output.truncated}>
        <p class="text-[11px] text-muted-foreground">Output was truncated.</p>
      </Show>

      <Show when={!hasStdout() && !hasResult() && !props.output.error}>
        <p class="text-xs text-muted-foreground">
          The snippet ran but produced no output.
        </p>
      </Show>
    </div>
  )
}
