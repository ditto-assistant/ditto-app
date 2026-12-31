import { ChevronDown } from "@/components/shell/AppIcons"
import { createMemo, createSignal, For, Show } from "solid-js"

import type { TokenUsage } from "@/api/LLM"
import { msg, T, useT, Var } from "@/i18n"
import { formatCompactTokens, formatMessageCost } from "@/lib/billingFormat"
import { autoEffortName, autoTierLevel, autoTierName } from "@/lib/autoDecision"
import { bittensorProviderLabel } from "@/lib/bittensorProviders"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"
import { BlockedSideEffectsPill } from "./BlockedSideEffectsPill"
import { ExcludedToolsPill } from "./ExcludedToolsPill"
import { MemoryComputationPill } from "./MemoryComputationPill"
import { RoutedToolGroupsInspector } from "./RoutedToolGroupsInspector"
import { usageCostLabel } from "./usageCostLabel"

interface TokenUsageDisplayProps {
  usage: TokenUsage
  /** Only the breakdown, always open: for a dialog that is its own surface. */
  detailsOnly?: boolean
}

const exactCountFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
})

const rateFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
})

const modelSpend = (nanoUsd: number) =>
  nanoUsd > 0 && nanoUsd < 10_000
    ? "<$0.00001"
    : `$${(nanoUsd / 1e9).toFixed(5)}`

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

  const costLabel = createMemo(() => usageCostLabel(props.usage, t))

  const breakdown = () => props.usage.estimatedInputBreakdown
  const execution = () => props.usage.execution
  const timings = () => props.usage.timings
  const routedToolGroups = () => props.usage.routedToolGroups
  const excludedToolGroups = () => props.usage.excludedToolGroups
  const revokedTools = () => props.usage.revokedTools
  const blockedSideEffects = () => props.usage.blockedSideEffects
  const memoryComputation = () => props.usage.memoryComputation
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
  // A different model answered than the one asked for: the selected model
  // failed before it said anything and the backend fell back. Said beside the
  // cost, not only in the details, or the reply reads as if the model setting
  // was ignored (backend#2306). Under Auto it replaces the Auto label, which
  // would otherwise credit Auto with the fallback model. A model mismatch
  // alone is not proof: the attempts must record the fallback, so a requested
  // alias such as "ditto/auto" is never reported as one.
  const shortModel = (model: string) => model.slice(model.lastIndexOf("/") + 1)
  const fallbackModel = createMemo(() => {
    if (!requestedMismatch()) return ""
    const fellBack = (execution()?.attempts ?? []).some(
      (attempt) =>
        attempt.fallbackReason === "model_fallback" ||
        attempt.routeKind === "stable_cross_model"
    )
    return fellBack ? shortModel(execution()?.finalModel ?? "") : ""
  })
  // The single model line repeats what one clean attempt would say, so the
  // attempt list appears only when there is a story to tell: a retry, a
  // failure, a fallback, or attempts the backend did not list.
  const showAttempts = createMemo(() => {
    const provenance = execution()
    const attempts = provenance?.attempts ?? []
    if ((provenance?.totalAttempts ?? attempts.length) > 1) return true
    return attempts.some(
      (attempt) =>
        attempt.outcome !== "succeeded" ||
        attempt.errorSummary ||
        attempt.fallbackReason
    )
  })
  const answeredModel = () => execution()?.finalModel ?? props.usage.model
  const seconds = (ms: number) =>
    t(msg("{{seconds}} s"), { seconds: (ms / 1000).toFixed(1) })
  const formatDuration = (ms: number) =>
    ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
  const timingSummaryPhases = createMemo(() => {
    const tm = timings()
    if (!tm) return []
    const phases: { label: string; value: string }[] = []
    if ((tm.queueWaitMs ?? 0) > 0)
      phases.push({
        label: t(msg("queue")),
        value: formatDuration(tm.queueWaitMs!),
      })
    if ((tm.preModelMs ?? 0) > 0)
      phases.push({
        label: t(msg("prep")),
        value: formatDuration(tm.preModelMs!),
      })
    if ((tm.ttftTotalMs ?? 0) > 0)
      phases.push({
        label: t(msg("TTFT")),
        value: formatDuration(tm.ttftTotalMs!),
      })
    if ((tm.reasoningMs ?? 0) > 0)
      phases.push({
        label: t(msg("reasoning")),
        value: formatDuration(tm.reasoningMs!),
      })
    if ((tm.decodeMs ?? 0) > 0)
      phases.push({
        label: t(msg("decode")),
        value: formatDuration(tm.decodeMs!),
      })
    if ((tm.toolMs ?? 0) > 0)
      phases.push({
        label: t(msg("tools")),
        value: formatDuration(tm.toolMs!),
      })
    if ((tm.postStreamMs ?? 0) > 0)
      phases.push({
        label: t(msg("save")),
        value: formatDuration(tm.postStreamMs!),
      })
    return phases
  })
  const topTimingStages = createMemo(() =>
    [...(timings()?.stages ?? [])].sort((a, b) => b.ms - a.ms).slice(0, 4)
  )

  return (
    <div
      class={cn(
        "min-w-0",
        props.detailsOnly
          ? "chat-token-usage-details text-sm text-muted-foreground"
          : "chat-token-usage mt-1.5 text-[11px] text-muted-foreground/70"
      )}
      data-expanded={expanded() ? "" : undefined}
    >
      <Show when={!props.detailsOnly}>
        <button
          type="button"
          aria-expanded={expanded() ? "true" : "false"}
          onClick={() => setExpanded((v) => !v)}
          class="chat-token-usage-trigger relative -mx-1 flex max-w-[calc(100%+0.5rem)] min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left whitespace-nowrap transition-colors before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] hover:bg-muted/40 hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          title={t(msg("Token usage and billing for this message"))}
        >
          <span class="chat-token-usage-summary min-w-0 truncate font-medium tabular-nums text-muted-foreground">
            {costLabel()}
          </span>
          <Show when={fallbackModel()}>
            {(model) => (
              <span
                class="chat-token-usage-fallback min-w-0 shrink-[999] truncate text-amber-700 dark:text-amber-400"
                data-testid="token-usage-fallback-summary"
                title={t(
                  msg(
                    "{{requested}} couldn't start this reply, so {{model}} answered instead."
                  ),
                  {
                    requested: execution()?.requestedModel ?? "",
                    model: execution()?.finalModel ?? "",
                  }
                )}
              >
                {"· "}
                {t(msg("Answered by {{model}}"), { model: model() })}
              </span>
            )}
          </Show>
          <Show when={routing() && !fallbackModel()}>
            {/* Only the model's name: the composer already says Auto is on,
              and the details say why it chose. It gives way first on a
              narrow rail so the cost stays whole. */}
            <span
              class="chat-token-usage-auto min-w-0 shrink-[999] truncate"
              data-testid="token-usage-auto-summary"
              title={t(msg("Chosen by Auto"))}
            >
              {"· "}
              {autoPickedModel() || t(msg("Auto"))}
            </span>
          </Show>
          <ChevronDown
            class={cn(
              "chat-token-usage-chevron h-3 w-3 flex-none transition-transform",
              expanded() && "rotate-180"
            )}
          />
        </button>
      </Show>
      <Show when={props.detailsOnly || expanded()}>
        <div
          class={cn(
            "chat-token-usage-panel w-full divide-y divide-border/40",
            props.detailsOnly
              ? "[&>*]:py-2.5"
              : "mt-1.5 max-w-[34rem] rounded-md border border-border/50 bg-muted/30 px-3 text-xs dark:bg-muted/20 [&>*]:py-2"
          )}
        >
          <section
            aria-label={t(msg("Model execution attempts"))}
            class="space-y-1.5"
          >
            <Show when={fallbackModel() ? execution() : undefined}>
              {(provenance) => (
                <div class="text-muted-foreground">
                  <T>
                    Requested <Var>{provenance().requestedModel}</Var>;
                    completed with <Var>{provenance().finalModel}</Var> after
                    provider fallback.
                  </T>
                </div>
              )}
            </Show>
            <DetailRow label={t(msg("Model"))}>
              <span class="font-medium text-muted-foreground">
                {answeredModel()}
              </span>
              {/* With provenance but no provider, say so rather than leave
                  it looking like the provider was simply not shown. */}
              <Show
                when={execution()?.finalProvider}
                fallback={
                  <Show when={execution()}>
                    <span class="text-muted-foreground/60">
                      {" · "}
                      {t(msg("provider unavailable"))}
                    </span>
                  </Show>
                }
              >
                {(provider) => {
                  // Factual provenance, so shown whatever the flags: a
                  // reply a Bittensor provider served says so.
                  const bittensor = () => bittensorProviderLabel(provider())
                  return (
                    <span
                      class="text-muted-foreground/60"
                      data-testid="token-usage-provider"
                      data-network={bittensor() ? "bittensor" : undefined}
                    >
                      {" · "}
                      {bittensor()
                        ? t(msg("On Bittensor · {{provider}}"), {
                            provider: bittensor() ?? "",
                          })
                        : provider()}
                    </span>
                  )
                }}
              </Show>
            </DetailRow>
            <Show when={routing()}>
              <div data-testid="token-usage-auto">
                <div class="font-medium text-muted-foreground">
                  {autoLevelLabel()
                    ? t(msg("Tuned by Auto · {{level}}"), {
                        level: autoLevelLabel(),
                      })
                    : t(msg("Tuned by Auto"))}
                </div>
                <div class="text-muted-foreground/70">{autoReasonLabel()}</div>
              </div>
            </Show>
            <Show when={autoTierName(routing()?.tier, t)}>
              {(tier) => (
                <DetailRow label={t(msg("Capability"))}>
                  <span
                    class="chat-auto-decision-tier"
                    data-testid="token-usage-tier"
                    data-tier={autoTierLevel(routing()?.tier)}
                    data-label={tier()}
                  >
                    {tier()}
                  </span>
                </DetailRow>
              )}
            </Show>
            <Show when={autoEffortName(routing()?.effort, t)}>
              {(effort) => (
                <DetailRow label={t(msg("Reasoning"))}>
                  <span class="font-medium text-muted-foreground">
                    {effort()}
                  </span>
                </DetailRow>
              )}
            </Show>
            <Show when={showAttempts() && execution()}>
              {(provenance) => (
                <div class="space-y-1.5 pt-0.5">
                  <Show when={(provenance().totalAttempts ?? 0) > 1}>
                    <div class="text-muted-foreground/60">
                      {t(msg("{{count}} tries"), {
                        count: provenance().totalAttempts,
                      })}
                    </div>
                  </Show>
                  <ol class="space-y-1.5">
                    <For each={provenance().attempts}>
                      {(attempt) => (
                        <li class="min-w-0">
                          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                            <span class="font-medium text-muted-foreground">
                              <T>
                                Try <Var>{attempt.ordinal}</Var>
                              </T>
                              <Show when={attempt.finalBilled}>
                                {" · "}
                                <T>Final billed attempt</T>
                              </Show>
                            </span>
                            <span class="tabular-nums">
                              {attempt.outcome.replaceAll("_", " ")}
                              {attempt.durationMs != null
                                ? ` · ${seconds(attempt.durationMs)}`
                                : ""}
                            </span>
                          </div>
                          <div class="[overflow-wrap:anywhere] text-muted-foreground/60">
                            {attempt.canonicalModel} · {attempt.provider}
                            {attempt.apiSurface
                              ? ` · ${attempt.apiSurface}`
                              : ""}
                          </div>
                          <Show
                            when={
                              attempt.errorSummary || attempt.fallbackReason
                            }
                          >
                            <div class="max-h-20 overflow-auto [overflow-wrap:anywhere] text-muted-foreground/60">
                              {attempt.errorSummary ?? attempt.fallbackReason}
                            </div>
                          </Show>
                        </li>
                      )}
                    </For>
                  </ol>
                </div>
              )}
            </Show>
          </section>
          <Show when={execution()?.orchestration}>
            {(trace) => (
              <section
                class="space-y-2 rounded-lg border p-3"
                aria-label={t(msg("Tool orchestration"))}
              >
                <div class="font-medium">
                  <T>Fast tools</T> ·{" "}
                  {trace().mode === "main_only"
                    ? t(msg("Selected model only"))
                    : trace().mode === "mercury"
                      ? "Mercury"
                      : "Mercury + Jev"}
                </div>
                <div class="text-muted-foreground">
                  <T>Selected final model</T>: {trace().mainModel}
                </div>
                {/* Plan usage is shown as a share of the week, not as money. */}
                <Show when={props.usage.planShare === undefined}>
                  <div class="tabular-nums">
                    {trace().steps.some((step) => step.role === "tool")
                      ? t(msg("Model and tool spend"))
                      : t(msg("Model spend"))}
                    : {modelSpend(trace().costNanoUsd)} / $
                    {(trace().limitNanoUsd / 1e9).toFixed(2)}
                  </div>
                </Show>
                <Show when={trace().steps.length > 0}>
                  <DetailRow
                    label={
                      trace().steps.some((step) => step.role === "tool")
                        ? t(msg("Model and tool time"))
                        : t(msg("Model time"))
                    }
                  >
                    <span class="tabular-nums">
                      {seconds(
                        trace().steps.reduce(
                          (ms, step) => ms + step.elapsedMs,
                          0
                        )
                      )}
                    </span>
                  </DetailRow>
                  <UsageRow
                    label={t(msg("Model calls"))}
                    value={
                      trace().steps.filter((step) => step.role !== "tool")
                        .length
                    }
                  />
                </Show>
                <ol class="space-y-1">
                  <For each={trace().steps}>
                    {(step) => (
                      <li class="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
                        <span>
                          {step.role} · {step.model}
                        </span>
                        <span class="tabular-nums">
                          {step.elapsedMs} ms
                          {step.usagePending
                            ? ` · ${t(msg("Usage pending"))}`
                            : props.usage.planShare === undefined
                              ? ` · ${modelSpend(step.costNanoUsd)}`
                              : ""}
                        </span>
                      </li>
                    )}
                  </For>
                </ol>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Usage is priced from provider receipts and current rates.
                    This is not a measured savings comparison.
                  </T>
                </p>
              </section>
            )}
          </Show>
          <Show when={(routedToolGroups()?.length ?? 0) > 0}>
            <RoutedToolGroupsInspector groups={routedToolGroups()} />
          </Show>
          <Show
            when={
              (excludedToolGroups()?.length ?? 0) > 0 ||
              (revokedTools()?.length ?? 0) > 0
            }
          >
            <section
              aria-label={t(msg("Paused tools for this turn"))}
              class="space-y-1"
            >
              <ExcludedToolsPill
                excludedToolGroups={excludedToolGroups()}
                revokedTools={revokedTools()}
              />
            </section>
          </Show>
          <Show when={(blockedSideEffects()?.length ?? 0) > 0}>
            <section
              aria-label={t(msg("Blocked unrequested actions"))}
              class="space-y-1"
            >
              <BlockedSideEffectsPill
                blockedSideEffects={blockedSideEffects()}
              />
            </section>
          </Show>
          <Show
            when={
              memoryComputation()?.verified &&
              (memoryComputation()?.memoriesAnalyzed ?? 0) > 0
            }
          >
            <section
              aria-label={t(msg("Memory verification"))}
              class="space-y-1"
            >
              <MemoryComputationPill
                computation={memoryComputation()}
                class="mt-0"
              />
            </section>
          </Show>
          <div class="space-y-1">
            {/* A measured 0ms is still a time; only a turn with none is hidden. */}
            <Show
              when={timings() !== undefined || totalDurationMs() !== undefined}
            >
              <DetailRow label={t(msg("Time"))} testId="token-usage-time">
                <span class="tabular-nums">
                  {seconds(timings()?.wallMs ?? totalDurationMs() ?? 0)}
                  <Show when={(timings()?.firstVisibleTextMs ?? 0) > 0}>
                    <span class="text-muted-foreground/60">
                      {" · "}
                      {t(msg("first text"))}{" "}
                      {formatDuration(timings()!.firstVisibleTextMs!)}
                    </span>
                  </Show>
                  <Show when={(timings()?.tokensPerSec ?? 0) > 0}>
                    <span class="text-muted-foreground/60">
                      {" · "}
                      {timings()!.tokensPerSec!.toFixed(1)} tok/s
                    </span>
                  </Show>
                </span>
              </DetailRow>
            </Show>
            <Show when={timingSummaryPhases().length > 0}>
              <div
                class="pt-0.5 text-muted-foreground/60"
                data-testid="token-usage-pipeline-timings"
              >
                <div class="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                  <For each={timingSummaryPhases()}>
                    {(phase) => (
                      <span>
                        {phase.label} {phase.value}
                      </span>
                    )}
                  </For>
                </div>
                <Show when={topTimingStages().length > 0}>
                  <div class="mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-muted-foreground/50 tabular-nums">
                    <For each={topTimingStages()}>
                      {(stage) => (
                        <span>
                          {stage.name} {formatDuration(stage.ms)}
                          {(stage.calls ?? 1) > 1 ? ` (×${stage.calls})` : ""}
                        </span>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>
            <UsageRow label={t(msg("Total tokens"))} value={totalTokens()} />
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
            <Show when={breakdown()}>
              {(b) => (
                <div class="pt-1 text-muted-foreground/60">
                  <div>
                    <T>First-call input (estimated):</T>
                  </div>
                  <div class="flex flex-wrap gap-x-3 tabular-nums">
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
          </div>
          <div class="space-y-1">
            <DetailRow
              label={
                props.usage.coveredByDitto
                  ? t(msg("Would have cost"))
                  : t(msg("Cost"))
              }
            >
              <span class="font-medium tabular-nums text-muted-foreground">
                {props.usage.coveredByDitto
                  ? formatMessageCost(props.usage.coveredCostCredits)
                  : costLabel()}
              </span>
            </DetailRow>
            {/* Without this, a one-word reply in a long chat costs more than
                the long reply before it for no visible reason. */}
            <Show when={props.usage.longPrompt}>
              {(longPrompt) => (
                <div
                  class="text-muted-foreground/60"
                  data-testid="token-usage-long-prompt"
                >
                  {t(
                    msg(
                      "Long chats cost more: from {{tokens}} input tokens in one model call, this model charges {{times}}× its usual input rate."
                    ),
                    {
                      tokens: exactCountFormatter.format(
                        longPrompt().thresholdTokens
                      ),
                      times: rateFormatter.format(
                        longPrompt().inputRateMultiplier
                      ),
                    }
                  )}
                </div>
              )}
            </Show>
            <Show when={props.usage.coveredByDitto}>
              <DetailRow label={t(msg("You paid"))} tone="covered">
                <T>$0 · Covered by Ditto</T>
              </DetailRow>
            </Show>
            <Show
              when={
                !execution()?.orchestration?.steps.length &&
                props.usage.agentTurns > 1
              }
            >
              <div class="text-muted-foreground/60">
                <T>
                  <Var>{props.usage.agentTurns}</Var> model calls, with input
                  re-sent (and re-counted) each step
                </T>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

// A label and its value on one line. The label keeps its width; a long value
// (a model id, a provider) wraps on its own side instead of pushing it out.
function DetailRow(props: {
  label: string
  testId?: string
  tone?: "covered"
  children: JSX.Element
}) {
  return (
    <div
      class={cn(
        "flex items-baseline justify-between gap-x-4",
        props.tone === "covered" &&
          "font-medium text-emerald-600 dark:text-emerald-400"
      )}
      data-testid={props.testId}
    >
      <span class="flex-none">{props.label}</span>
      <span class="min-w-0 text-right [overflow-wrap:anywhere]">
        {props.children}
      </span>
    </div>
  )
}

function UsageRow(props: { label: string; value?: number; note?: string }) {
  return (
    <div class="flex items-baseline justify-between gap-x-4">
      <span class="min-w-0">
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
