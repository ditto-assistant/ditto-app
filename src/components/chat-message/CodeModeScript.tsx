import { Copy } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  untrack,
} from "solid-js"
import { toast } from "@/lib/toast"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { formatCodeModeScript } from "@/lib/formatCodeModeScript"
import type { CodeModeToken } from "@/lib/highlightCodeModeScript"

/** Prepare only after a visible disclosure is requested; closing cancels both
 * queued work and publication of an in-flight result. */
export function createCodeModePreparation(
  source: Accessor<string | null>,
  enabled: Accessor<boolean>,
  formatAs: "javascript" | "json" = "javascript"
) {
  const [formatted, setFormatted] = createSignal<{
    source: string
    tokens: CodeModeToken[]
  }>()

  const active = createMemo(enabled)
  createEffect(
    () => (active() ? source() : null),
    (original) => {
      if (original === null || untrack(formatted)?.source === original) return
      let cancelled = false
      queueMicrotask(() => {
        if (!cancelled) void prepare(original)
      })
      async function prepare(original: string) {
        const text =
          formatAs === "json"
            ? (() => {
                try {
                  return JSON.stringify(JSON.parse(original), null, 2)
                } catch {
                  return original
                }
              })()
            : await formatCodeModeScript(original)
        if (cancelled) return
        try {
          const { highlightCodeModeScript, highlightJsonOutput } =
            await import("@/lib/highlightCodeModeScript")
          if (!cancelled)
            setFormatted({
              source: original,
              tokens:
                formatAs === "json"
                  ? highlightJsonOutput(text)
                  : highlightCodeModeScript(text),
            })
        } catch {
          if (!cancelled) setFormatted({ source: original, tokens: [{ text }] })
        }
      }
      return () => {
        cancelled = true
      }
    }
  )

  return () => {
    const result = formatted()
    return result?.source === source() ? result : undefined
  }
}

/** Display only: preparation belongs to the disclosure, so it can remain
 * closed until text and colors are ready. Copy uses the displayed text, including prepared formatting. */
export function CodeModeScript(props: {
  source: string
  tokens?: CodeModeToken[]
  language?: "JavaScript" | "JSON"
}) {
  const t = useT()
  const copySource = async () => {
    const text =
      props.tokens?.map((token) => token.text).join("") ?? props.source
    if (await copyTextToClipboard(text)) {
      toast.success(t(msg("Copied to clipboard")))
    } else {
      toast.error(t(msg("Failed to copy")))
    }
  }

  return (
    <div class="min-w-0 max-w-full" data-testid="code-mode-script">
      <div class="flex min-w-0 items-center justify-between gap-2 border-b border-border pb-1">
        <div class="flex items-baseline gap-2 text-xs text-muted-foreground">
          <span class="font-medium">
            <T>Code</T>
          </span>
          <span>{props.language ?? "JavaScript"}</span>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => void copySource()}
          aria-label={t(msg("Copy script"))}
        >
          <Copy size={14} aria-hidden="true" />
          <T>Copy</T>
        </button>
      </div>
      <pre
        class="m-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] py-3 font-mono text-xs leading-relaxed text-foreground"
        data-testid="code-mode-source"
      >
        <code>
          <For each={props.tokens ?? [{ text: props.source }]}>
            {(token) => <span class={token.className}>{token.text}</span>}
          </For>
        </code>
      </pre>
    </div>
  )
}
