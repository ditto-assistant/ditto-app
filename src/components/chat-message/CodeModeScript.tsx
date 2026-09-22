import { Copy } from "lucide-solid"
import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { formatCodeModeScript } from "@/lib/formatCodeModeScript"
import type { CodeModeToken } from "@/lib/highlightCodeModeScript"

/** A display-only view: the tool arguments and copied source stay untouched. */
export function CodeModeScript(props: { source: string }) {
  const t = useT()
  let body: HTMLDivElement | undefined
  const [settledHeight, setSettledHeight] = createSignal<number>()
  const [formatted, setFormatted] = createSignal<{
    source: string
    tokens: CodeModeToken[]
  }>()

  createEffect(() => {
    const source = props.source
    let cancelled = false
    // Coalesce valid argument updates during streaming; unmounting a closed
    // disclosure cancels work before loading or running either parser.
    const timer = setTimeout(() => void prepare(), 100)
    onCleanup(() => {
      cancelled = true
      clearTimeout(timer)
    })
    async function prepare() {
      const text = await formatCodeModeScript(source)
      if (cancelled) return
      try {
        const { highlightCodeModeScript } =
          await import("@/lib/highlightCodeModeScript")
        if (!cancelled)
          setFormatted({ source, tokens: highlightCodeModeScript(text) })
      } catch {
        if (!cancelled) setFormatted({ source, tokens: [{ text }] })
      }
    }
  })

  // Never expose raw/stale text while either async stage is pending. Publish
  // the formatted text and its colors together in one ready-state update.
  const ready = () => {
    const result = formatted()
    return result?.source === props.source ? result : undefined
  }

  // Keep a settled script's space during replacement so streaming updates do
  // not collapse a tall block to the loader. Release that height when ready;
  // a shorter replacement must not leave a permanently oversized blank area.
  onMount(() => {
    if (!body || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height
      if (ready() && height && height > 0) setSettledHeight(Math.ceil(height))
    })
    observer.observe(body)
    onCleanup(() => observer.disconnect())
  })

  const copySource = async () => {
    if (await copyTextToClipboard(props.source)) {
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
          <span>JavaScript</span>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => void copySource()}
          aria-label={t(msg("Copy original script"))}
        >
          <Copy size={14} aria-hidden="true" />
          <T>Copy</T>
        </button>
      </div>
      <div
        ref={body}
        class="min-h-16"
        style={{
          "min-height":
            !ready() && settledHeight() ? `${settledHeight()}px` : undefined,
        }}
        aria-busy={!ready()}
        data-testid="code-mode-body"
      >
        <Show
          when={ready()}
          fallback={
            <div
              class="flex min-h-16 items-center text-xs text-muted-foreground"
              role="status"
            >
              <T>Preparing script…</T>
            </div>
          }
        >
          {(result) => (
            <pre
              class="m-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] py-3 font-mono text-xs leading-relaxed text-foreground"
              data-testid="code-mode-source"
            >
              <code>
                <For each={result().tokens}>
                  {(token) => <span class={token.className}>{token.text}</span>}
                </For>
              </code>
            </pre>
          )}
        </Show>
      </div>
    </div>
  )
}
