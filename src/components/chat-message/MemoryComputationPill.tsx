import { CheckCircle2, ChevronDown } from "@/components/shell/AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"

import type { MemoryComputationSummary } from "@/api/LLM"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

interface MemoryComputationPillProps {
  computation?: MemoryComputationSummary
  class?: string
}

const formatDuration = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`

/**
 * Subtle collapsible verification pill rendered when an assistant reply used
 * sandboxed deterministic aggregation over retrieved memories. Renders nothing
 * when absent or unverified so ordinary chat turns remain completely clean.
 */
export function MemoryComputationPill(props: MemoryComputationPillProps) {
  const t = useT()
  const [expanded, setExpanded] = createSignal(false)
  const panelId = `memory-computation-${createUniqueId()}`

  const verified = createMemo(() => {
    const c = props.computation
    return c && c.verified && c.memoriesAnalyzed > 0 ? c : undefined
  })

  const label = createMemo(() => {
    const comp = verified()
    const count = comp?.memoriesAnalyzed ?? 0
    if (comp?.operation === "list_completeness") {
      return count === 1
        ? t(msg("List verified across 1 memory"))
        : t(msg("List verified across {{count}} memories"), { count })
    }
    if (comp?.operation === "event_state_replay") {
      return count === 1
        ? t(msg("State replayed across 1 memory"))
        : t(msg("State replayed across {{count}} memories"), { count })
    }
    return count === 1
      ? t(msg("Verified across 1 memory"))
      : t(msg("Verified across {{count}} memories"), { count })
  })

  const checkKindLabel = createMemo(() => {
    const op = verified()?.operation
    if (op === "list_completeness") return t(msg("List completeness check"))
    if (op === "event_state_replay") return t(msg("Temporal state replay"))
    return t(msg("Deterministic check"))
  })

  return (
    <Show when={verified()}>
      {(comp) => (
        <div
          class={cn(
            "not-prose mt-1.5 inline-flex max-w-full flex-col",
            props.class
          )}
          data-testid="memory-computation-pill"
          data-expanded={expanded() ? "true" : "false"}
          data-operation={comp().operation || undefined}
        >
          <button
            type="button"
            class="inline-flex min-h-8 max-w-full items-center gap-1.5 self-start rounded-full border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-1 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300 dark:hover:bg-emerald-400/18"
            aria-expanded={expanded() ? "true" : "false"}
            aria-controls={panelId}
            data-testid="memory-computation-trigger"
            onClick={() => setExpanded((v) => !v)}
          >
            <CheckCircle2 class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span class="truncate">{label()}</span>
            <ChevronDown
              class={cn(
                "h-3 w-3 shrink-0 transition-transform",
                expanded() && "rotate-180"
              )}
              aria-hidden="true"
            />
          </button>

          <Show when={expanded()}>
            <div
              id={panelId}
              class="mt-1.5 max-w-md rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground dark:bg-muted/20"
              data-testid="memory-computation-details"
            >
              <p class="font-medium text-foreground">{comp().summary}</p>
              <Show when={(comp().details?.length ?? 0) > 0}>
                <ul class="mt-1.5 space-y-0.5 text-[11px] leading-relaxed">
                  <For each={comp().details}>
                    {(line) => <li class="break-words">{line}</li>}
                  </For>
                </ul>
              </Show>
              <div class="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground/75 tabular-nums">
                <span>{checkKindLabel()}</span>
                <Show when={comp().operation}>
                  {(op) => <span>· {op().replaceAll("_", " ")}</span>}
                </Show>
                <Show when={comp().durationMs >= 0}>
                  <span>· {formatDuration(comp().durationMs)}</span>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      )}
    </Show>
  )
}
