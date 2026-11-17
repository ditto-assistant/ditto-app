import { Home, X } from "lucide-solid"
import { Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { homeContextLabel } from "@/lib/homeContextAttachment"

/**
 * The Home conversation a chat was opened with (DITTO-2915), shown as context
 * rather than as text. On the composer it can be removed; on a sent message it
 * records what the agent was given.
 */
export function HomeContextChip(props: {
  title: string
  turns: number
  onRemove?: () => void
  class?: string
}) {
  const t = useT()
  const label = () => homeContextLabel(props.title)
  const detail = () =>
    props.turns === 1
      ? t(msg("1 exchange"))
      : t(msg("{{count}} exchanges"), { count: props.turns })
  return (
    <div
      class={`inline-flex max-w-full min-h-9 items-center gap-2 rounded-full border border-border bg-background/85 py-1 pl-3 text-xs shadow-sm backdrop-blur-md ${props.onRemove ? "pr-1" : "pr-3"} ${props.class ?? ""}`}
      data-home-context
      title={t(msg("Home conversation: {{title}}"), { title: props.title })}
    >
      <Home
        size={14}
        class="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span class="shrink-0 font-medium">{t(msg("From Home"))}</span>
      <Show when={label()}>
        <span class="min-w-0 truncate text-muted-foreground">{label()}</span>
      </Show>
      <span class="shrink-0 text-muted-foreground">· {detail()}</span>
      <Show when={props.onRemove}>
        <button
          type="button"
          class="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-label={t(msg("Remove Home conversation from this chat"))}
          onClick={() => props.onRemove?.()}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </Show>
    </div>
  )
}

export default HomeContextChip
