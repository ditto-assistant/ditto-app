import { Copy } from "lucide-solid"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { toast } from "sonner-solid"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { formatCodeModeScript } from "@/lib/formatCodeModeScript"

/** A display-only view: the tool arguments and copied source stay untouched. */
export function CodeModeScript(props: { source: string }) {
  const t = useT()
  const [formatted, setFormatted] = createSignal<{
    source: string
    text: string
  }>()

  createEffect(() => {
    const source = props.source
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    void formatCodeModeScript(source).then((text) => {
      if (!cancelled) setFormatted({ source, text })
    })
  })

  const display = () => {
    const result = formatted()
    return result?.source === props.source ? result.text : props.source
  }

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
      <pre
        class="m-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] py-3 font-mono text-xs leading-relaxed text-foreground"
        data-testid="code-mode-source"
      >
        <code>{display()}</code>
      </pre>
    </div>
  )
}
