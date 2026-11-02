import { ChevronDown } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import { T, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

const COLLAPSE_THRESHOLD = 300

interface CollapsibleSectionProps {
  title: string
  icon?: JSX.Element
  children: JSX.Element
  defaultExpanded?: boolean
  class?: string
}

export function CollapsibleSection(props: CollapsibleSectionProps) {
  const [expanded, setExpanded] = createSignal(props.defaultExpanded ?? true)

  return (
    <div class={cn("rounded-xl border border-white/[0.08]", props.class)}>
      <button
        type="button"
        onClick={() => setExpanded(!expanded())}
        aria-expanded={expanded() ? "true" : "false"}
        class="flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-muted/50"
      >
        <Show when={props.icon}>
          <span class="shrink-0 text-primary/80">{props.icon}</span>
        </Show>
        <span class="flex-1 truncate">{props.title}</span>
        <ChevronDown
          class={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
            expanded() && "rotate-180"
          )}
        />
      </button>
      <Show when={expanded()}>
        <div class="border-t border-border px-4 py-3">{props.children}</div>
      </Show>
    </div>
  )
}

interface CollapsibleTextProps {
  text: string
  threshold?: number
  class?: string
}

/** Auto-collapses text longer than threshold (default 300 chars). */
export function CollapsibleText(props: CollapsibleTextProps) {
  const threshold = () => props.threshold ?? COLLAPSE_THRESHOLD
  const isLong = () => props.text.length > threshold()
  const [expanded, setExpanded] = createSignal(!isLong())

  const displayText = () =>
    expanded() ? props.text : props.text.slice(0, threshold()) + "..."

  return (
    <div class={props.class}>
      <pre class="max-h-[400px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-foreground/85">
        {displayText()}
      </pre>
      <Show when={isLong()}>
        <button
          type="button"
          onClick={() => setExpanded(!expanded())}
          class="mt-2 flex items-center gap-1 text-[11px] font-medium text-primary/70 transition-colors hover:text-primary"
        >
          <ChevronDown
            class={cn(
              "h-3.5 w-3.5 transition-transform duration-200",
              expanded() && "rotate-180"
            )}
          />
          {expanded() ? (
            <T>Collapse</T>
          ) : (
            <T>
              Show all (<Var>{props.text.length.toLocaleString()}</Var> chars)
            </T>
          )}
        </button>
      </Show>
    </div>
  )
}
