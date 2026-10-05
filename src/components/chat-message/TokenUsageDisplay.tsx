import { ChevronDown, Coins } from "@/components/v2/V2AppIcons"
import { createMemo, createSignal, For, Show } from "solid-js"

import type { TokenUsage } from "@/api/LLM"
import { msg, T, useT, Var } from "@/i18n"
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
 * `chat.usage` stream event. Collapsed: the cost or billing status only.
 * Expanded: exact input/cached/output/reasoning token counts, billable
 * embedding characters, and, when available, the estimated input composition.
 * Token counts are exact provider totals accumulated across every agent turn.
 */
export function TokenUsageDisplay(props: TokenUsageDisplayProps) {
  const t = useT()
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
    if (props.usage.byok) return t(msg("Billed by your provider"))
    if (props.usage.coveredByDitto)
      return t(msg("{{cost}} covered by Ditto"), {
        cost: formatMessageCost(props.usage.coveredCostCredits),
      })
    if (!props.usage.billed) return t(msg("No Ditto charge"))
    if (!props.usage.costAvailable) return t(msg("Cost unavailable"))
    return formatMessageCost(props.usage.costCredits)
  })

  const breakdown = () => props.usage.estimatedInputBreakdown
  const execution = () => props.usage.execution
  // Only a turn whose model Auto chose. Routing metadata in any other mode is
  // not Auto's and is not labelled as such.
  const routing = () => {
    const chosen = props.usage.execution?.routing
    return chosen?.mode === "auto" ? chosen : undefined
  }
  // The model Auto gave this turn, without the vendor prefix: short enough to
  // sit beside the cost, so the reply says at a glance that Auto picked it.
  const autoPickedModel = createMemo(() => {
    if (!routing()) return ""
    // Only the model known to have answered. Without it the line stays
    // generic rather than name the model that was merely asked for.
    const model = props.usage.execution?.finalModel ?? ""
    return model.slice(model.lastIndexOf("/") + 1)
  })

  // Why Auto chose what it chose, in a sentence. An unknown level or reason
  // (a newer backend) falls back to the plain fact that Auto chose.
  const autoLevelLabel = createMemo(() => {
    switch (routing()?.level) {
      case "quick":
        return t(msg("Quick"))
      case "balanced":
        return t(msg("Balanced"))
      case "thorough":
        return t(msg("Thorough"))
      default:
        return ""
    }
  })
  const autoReasonLabel = createMemo(() => {
    switch (routing()?.reason) {
      case "simple":
        return t(msg("A simple message, so the fastest model."))
      case "standard":
        return t(msg("Everyday work at this Auto level."))
      case "hard":
        return t(msg("A hard question, so a stronger model."))
      case "continuing":
        return t(msg("Stayed on this conversation's model."))
      case "unavailable":
        return t(
          msg("The usual model isn't available to you, so another answered.")
        )
      default:
        return t(msg("Used this Auto level's usual model."))
    }
  })
  // Wall-clock time the model calls took, across every attempt. Shown only
  // when every attempt was timed: a sum missing one would be labelled the
  // total while undercounting it.
  const totalDurationMs = createMemo(() => {
    const provenance = execution()
    const attempts = provenance?.attempts ?? []
    if (attempts.length === 0) return undefined
    // Some attempts are not listed: the listed ones are not the whole turn.
    if (
      provenance?.totalAttempts != null &&
      attempts.length !== provenance.totalAttempts
    )
      return undefined
    let total = 0
    for (const attempt of attempts) {
      if (attempt.durationMs == null) return undefined
      total += attempt.durationMs
    }
    return total
  })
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
        title={t(msg("Token usage and billing for this message"))}
      >
        <Coins class="h-3 w-3" />
        <span class="chat-token-usage-summary min-w-max shrink-0 font-medium tabular-nums text-muted-foreground">
          {costLabel()}
        </span>
        <Show when={routing()}>
          <span
            class="chat-token-usage-auto text-muted-foreground"
            data-testid="token-usage-auto-summary"
            title={t(msg("Auto picked the model for this reply"))}
          >
            {autoPickedModel()
              ? t(msg("· Auto picked {{model}}"), { model: autoPickedModel() })
              : t(msg("· Auto picked the model"))}
          </span>
        </Show>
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
                <T>
                  Requested <Var>{provenance().requestedModel}</Var>; completed
                  with <Var>{provenance().finalModel}</Var> after provider
                  fallback.
                </T>
              </p>
            )}
          </Show>
          <Show when={execution()}>
            {(provenance) => (
              <section
                aria-label={t(msg("Model execution attempts"))}
                class="space-y-1 border-b border-border/40 pb-1"
              >
                <Show when={routing()}>
                  <div
                    class="flex flex-wrap justify-between gap-x-3"
                    data-testid="token-usage-auto"
                  >
                    <span>
                      {autoLevelLabel()
                        ? t(msg("Auto · {{level}}"), {
                            level: autoLevelLabel(),
                          })
                        : t(msg("Auto"))}
                    </span>
                    <span class="font-medium">{autoReasonLabel()}</span>
                  </div>
                </Show>
                <div class="flex flex-wrap justify-between gap-x-3">
                  <span>
                    <T>Requested</T>
                  </span>
                  <span class="break-all font-medium">
                    {provenance().requestedModel}
                  </span>
                </div>
                <div class="flex flex-wrap justify-between gap-x-3">
                  <span>
                    <T>Completed</T>
                  </span>
                  <span class="break-all font-medium">
                    {provenance().finalModel ?? props.usage.model} ·{" "}
                    {provenance().finalProvider ??
                      t(msg("provider unavailable"))}
                  </span>
                </div>
                <ol class="space-y-1 pt-1">
                  <For each={provenance().attempts}>
                    {(attempt) => (
                      <li class="rounded border border-border/30 px-2 py-1">
                        <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                          <strong>
                            <T>
                              Try <Var>{attempt.ordinal}</Var>
                            </T>
                            <Show when={attempt.finalBilled}>
                              {" · "}
                              <T>Final billed attempt</T>
                            </Show>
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
          {/* A measured 0ms is still a time; only a turn with none is hidden. */}
          <Show when={totalDurationMs() !== undefined}>
            <div
              class="flex items-baseline justify-between gap-3"
              data-testid="token-usage-time"
            >
              <span>
                <T>Time</T>
              </span>
              <span class="tabular-nums">
                {t(msg("{{seconds}} s"), {
                  seconds: ((totalDurationMs() ?? 0) / 1000).toFixed(1),
                })}
              </span>
            </div>
          </Show>
          <UsageRow label={t(msg("Total tokens"))} value={totalTokens()} />
          <Show when={execution()?.totalAttempts}>
            {(count) => (
              <div>
                {count() === 1
                  ? t(msg("1 try"))
                  : t(msg("{{count}} tries"), { count: count() })}
              </div>
            )}
          </Show>
          <UsageRow
            label={t(msg("Input"))}
            value={props.usage.inputTokens}
            note={
              cachePercent() > 0
                ? t(msg("{{pct}}% from cache"), { pct: cachePercent() })
                : undefined
            }
          />
          <UsageRow
            label={t(msg("Output"))}
            value={props.usage.outputTokens}
            note={
              props.usage.reasoningTokens
                ? t(msg("incl. {{count}} reasoning"), {
                    count: exactCountFormatter.format(
                      props.usage.reasoningTokens
                    ),
                  })
                : undefined
            }
          />
          <Show when={(props.usage.embeddingCharacters ?? 0) > 0}>
            <UsageRow
              label={t(msg("Embedding billable characters"))}
              value={props.usage.embeddingCharacters}
            />
          </Show>
          <div class="flex items-baseline justify-between gap-3 border-t border-border/40 pt-1">
            <span>
              {props.usage.coveredByDitto ? (
                <T>Would have cost</T>
              ) : (
                <T>Cost</T>
              )}
            </span>
            <span class="tabular-nums font-medium text-muted-foreground">
              {props.usage.coveredByDitto
                ? formatMessageCost(props.usage.coveredCostCredits)
                : costLabel()}
            </span>
          </div>
          <Show when={props.usage.coveredByDitto}>
            <div class="flex items-baseline justify-between gap-3 font-medium text-emerald-600 dark:text-emerald-400">
              <span>
                <T>You paid</T>
              </span>
              <span>
                <T>$0 · Covered by Ditto</T>
              </span>
            </div>
          </Show>
          <Show when={props.usage.agentTurns > 1}>
            <div class="text-muted-foreground/60">
              <T>
                <Var>{props.usage.agentTurns}</Var> model calls, with input
                re-sent (and re-counted) each step
              </T>
            </div>
          </Show>
          <Show when={breakdown()}>
            {(b) => (
              <div class="border-t border-border/40 pt-1 text-muted-foreground/60">
                <div class="mb-0.5">
                  <T>First-call input (estimated):</T>
                </div>
                <div class="flex flex-wrap gap-x-3">
                  <span>
                    <T>
                      system{" "}
                      <Var>{formatCompactTokens(b().systemPromptTokens)}</Var>
                    </T>
                  </span>
                  <span>
                    <T>
                      tools{" "}
                      <Var>{formatCompactTokens(b().toolSchemaTokens)}</Var>
                    </T>
                  </span>
                  <span>
                    <T>
                      history{" "}
                      <Var>{formatCompactTokens(b().historyTokens)}</Var>
                    </T>
                  </span>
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
