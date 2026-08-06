import { ChevronDown, Coins } from "@/components/v2/V2AppIcons"
import { createMemo, createSignal, For, Show } from "solid-js"

import type { TokenUsage } from "@/api/LLM"
import { formatCompactTokens, formatMessageCost } from "@/lib/billingFormat"
import { cn } from "@/lib/utils"

interface TokenUsageDisplayProps {
  usage: TokenUsage
}

const exactCountFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
})

/**
 * Per-message token + cost transparency footer, fed by the terminal
 * `chat.usage` stream event. Collapsed: one muted line (turns · tokens · cost).
 * Expanded: exact input/cached/output/reasoning token counts, billable
 * embedding characters, and, when available, the estimated input composition.
 * Token counts are exact provider totals accumulated across every agent turn.
 */
export function TokenUsageDisplay(props: TokenUsageDisplayProps) {
  const [expanded, setExpanded] = createSignal(false)

  const totalTokens = createMemo(
    () => props.usage.inputTokens + props.usage.outputTokens
  )

  const cachePercent = createMemo(() => {
    if (!props.usage.cachedInputTokens || props.usage.inputTokens <= 0) return 0
    return Math.round(
      (props.usage.cachedInputTokens / props.usage.inputTokens) * 100
    )
  })

  const costLabel = createMemo(() => {
    if (props.usage.byok) return "Billed by your provider"
    if (props.usage.coveredByDitto)
      return `${formatMessageCost(props.usage.coveredCostCredits)} covered by Ditto`
    if (!props.usage.billed) return "No Ditto charge"
    if (!props.usage.costAvailable) return "Cost unavailable"
    return formatMessageCost(props.usage.costCredits)
  })

  const breakdown = () => props.usage.estimatedInputBreakdown
  const execution = () => props.usage.execution
  const requestedMismatch = createMemo(() => {
    const provenance = execution()
    return Boolean(
      provenance?.requestedModel &&
      provenance.finalModel &&
      provenance.requestedModel !== provenance.finalModel
    )
  })

  return (
    <div class="chat-token-usage mt-1.5 text-[11px] text-muted-foreground/70">
      <button
        type="button"
        aria-expanded={expanded()}
        onClick={() => setExpanded((v) => !v)}
        class="chat-token-usage-trigger flex items-center gap-1 rounded px-1 py-0.5 -mx-1 hover:text-muted-foreground hover:bg-muted/40 transition-colors"
        title="Token usage and billing for this message"
      >
        <Coins class="h-3 w-3" />
        <span class="chat-token-usage-summary">
          <Show when={execution()?.totalAttempts}>
            {(count) => (
              <>
                {count()} {count() === 1 ? "try" : "tries"} ·{" "}
              </>
            )}
          </Show>
          {formatCompactTokens(totalTokens())} tokens · {costLabel()}
          <Show when={props.usage.agentTurns > 1}>
            {" "}
            · {props.usage.agentTurns} steps
          </Show>
        </span>
        <ChevronDown
          class={cn(
            "chat-token-usage-chevron h-3 w-3 transition-transform",
            expanded() && "rotate-180"
          )}
        />
      </button>
      <Show when={expanded()}>
        <div class="mt-1 max-w-[min(34rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-border/50 bg-muted/30 px-2.5 py-2 space-y-1 dark:bg-muted/20">
          <Show when={requestedMismatch() && execution()}>
            {(provenance) => (
              <p class="mb-1 rounded bg-muted/60 px-2 py-1 text-muted-foreground">
                Requested {provenance().requestedModel}; completed with{" "}
                {provenance().finalModel} after provider fallback.
              </p>
            )}
          </Show>
          <Show when={execution()}>
            {(provenance) => (
              <section
                aria-label="Model execution attempts"
                class="space-y-1 border-b border-border/40 pb-1"
              >
                <div class="flex flex-wrap justify-between gap-x-3">
                  <span>Requested</span>
                  <span class="break-all font-medium">
                    {provenance().requestedModel}
                  </span>
                </div>
                <div class="flex flex-wrap justify-between gap-x-3">
                  <span>Completed</span>
                  <span class="break-all font-medium">
                    {provenance().finalModel ?? props.usage.model} ·{" "}
                    {provenance().finalProvider ?? "provider unavailable"}
                  </span>
                </div>
                <ol class="space-y-1 pt-1">
                  <For each={provenance().attempts}>
                    {(attempt) => (
                      <li class="rounded border border-border/30 px-2 py-1">
                        <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                          <strong>
                            Try {attempt.ordinal}
                            {attempt.finalBilled
                              ? " · Final billed attempt"
                              : ""}
                          </strong>
                          <span>
                            {attempt.outcome.replaceAll("_", " ")}
                            {attempt.durationMs != null
                              ? ` · ${attempt.durationMs} ms`
                              : ""}
                          </span>
                        </div>
                        <div class="break-words text-muted-foreground/70">
                          {attempt.canonicalModel} · {attempt.provider}
                          {attempt.apiSurface ? ` · ${attempt.apiSurface}` : ""}
                        </div>
                        <Show
                          when={attempt.errorSummary || attempt.fallbackReason}
                        >
                          <div class="max-h-20 overflow-auto break-words text-muted-foreground/70">
                            {attempt.errorSummary ?? attempt.fallbackReason}
                          </div>
                        </Show>
                      </li>
                    )}
                  </For>
                </ol>
              </section>
            )}
          </Show>
          <UsageRow
            label="Input"
            value={props.usage.inputTokens}
            note={
              cachePercent() > 0 ? `${cachePercent()}% from cache` : undefined
            }
          />
          <UsageRow
            label="Output"
            value={props.usage.outputTokens}
            note={
              props.usage.reasoningTokens
                ? `incl. ${exactCountFormatter.format(props.usage.reasoningTokens)} reasoning`
                : undefined
            }
          />
          <Show when={(props.usage.embeddingCharacters ?? 0) > 0}>
            <UsageRow
              label="Embedding billable characters"
              value={props.usage.embeddingCharacters}
            />
          </Show>
          <div class="flex items-baseline justify-between gap-3 border-t border-border/40 pt-1">
            <span>
              {props.usage.coveredByDitto ? "Would have cost" : "Cost"}
            </span>
            <span class="tabular-nums font-medium text-muted-foreground">
              {props.usage.coveredByDitto
                ? formatMessageCost(props.usage.coveredCostCredits)
                : costLabel()}
            </span>
          </div>
          <Show when={props.usage.coveredByDitto}>
            <div class="flex items-baseline justify-between gap-3 font-medium text-emerald-600 dark:text-emerald-400">
              <span>You paid</span>
              <span>$0 · Covered by Ditto</span>
            </div>
          </Show>
          <Show when={props.usage.agentTurns > 1}>
            <div class="text-muted-foreground/60">
              {props.usage.agentTurns} model calls, with input re-sent (and
              re-counted) each step
            </div>
          </Show>
          <Show when={breakdown()}>
            {(b) => (
              <div class="border-t border-border/40 pt-1 text-muted-foreground/60">
                <div class="mb-0.5">First-call input (estimated):</div>
                <div class="flex flex-wrap gap-x-3">
                  <span>
                    system {formatCompactTokens(b().systemPromptTokens)}
                  </span>
                  <span>tools {formatCompactTokens(b().toolSchemaTokens)}</span>
                  <span>history {formatCompactTokens(b().historyTokens)}</span>
                </div>
              </div>
            )}
          </Show>
          <div class="text-muted-foreground/50">{props.usage.model}</div>
        </div>
      </Show>
    </div>
  )
}

function UsageRow(props: { label: string; value?: number; note?: string }) {
  return (
    <div class="flex items-baseline justify-between gap-3">
      <span>
        {props.label}
        <Show when={props.note}>
          <span class="text-muted-foreground/50"> ({props.note})</span>
        </Show>
      </span>
      <span class="tabular-nums">
        {exactCountFormatter.format(props.value ?? 0)}
      </span>
    </div>
  )
}
