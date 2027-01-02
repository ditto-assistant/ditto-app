import { waitsForCreator } from "./workflowAttention"
import { AlertTriangle, Bot, CheckCircle2, Clock, Send } from "lucide-solid"
import { Component, createEffect, createMemo, For, Show } from "solid-js"
import {
  fmtShortDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import {
  decisionOutcome,
  type RecipeRun,
  type WorkflowLastRunView,
} from "@/api/recipes"
import { readableRunError } from "@/components/recipes/runPresentation"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { requestThread } from "@/hooks/useHomeScreen"
import { useWorkflowStatus } from "@/hooks/useRecipes"
import { msg, T, useT } from "@/i18n"
import { isMainAgentID, mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { latestQueryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import {
  cardBox,
  helperText,
  insetBox,
  SecondaryAction,
  sectionHeading,
  TextAction,
} from "./WorkflowActions"
import { destinationKindLabel, wakeModeLabel } from "./WorkflowOwnershipFields"

/** A button that wraps inside its column instead of running past the card. */
const wrappingAction =
  "h-auto min-h-7! max-w-full shrink whitespace-normal py-0.5 text-left wrap-anywhere"

function sessionIdFromChatHref(href: string | undefined): string | null {
  if (!href) return null
  const trimmed = href.trim()
  const match = /^\/chat\/([^/?#]+)/.exec(trimmed)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

type LastRun = Pick<
  WorkflowLastRunView,
  | "runId"
  | "status"
  | "outcome"
  | "outcomeReason"
  | "startedAt"
  | "finishedAt"
  | "createdAt"
> & { wokeAgent?: boolean; deliveredHref?: string }

/**
 * The last run to name: this card's own, unless the page's run history already
 * has a newer one, or the end of the same one. The two are read separately, so
 * either can be a moment behind.
 */
export function newestLastRun(
  own: WorkflowLastRunView | null | undefined,
  listed: RecipeRun | undefined
): LastRun | undefined {
  if (!listed) return own ?? undefined
  const same = own?.runId === listed.id
  if (
    own &&
    (same
      ? !!own.finishedAt || !listed.finishedAt
      : Date.parse(own.createdAt) >= Date.parse(listed.createdAt))
  )
    return own
  return {
    ...(same ? own : undefined),
    runId: listed.id,
    status: listed.status,
    outcome: listed.outcome,
    outcomeReason: listed.outcomeReason,
    startedAt: listed.startedAt,
    finishedAt: listed.finishedAt,
    createdAt: listed.createdAt,
  }
}

/**
 * Single aggregated status view for a workflow (`GET /api/v5/workflows/{id}/status`).
 * Displays owner agent, output destination & wake policy, schedule state,
 * clickable last run, waiting approvals routed to agent chat, and recent failures.
 */
export const WorkflowStatusCard: Component<{
  recipeId: string
  onSelectRun?: (runId: string) => void
  // What a run was given, on one line, to tell failures apart. Empty when it
  // had no inputs or isn't known.
  inputsFor?: (runId: string) => string
  // Stands for the runs and schedules the page shows, undefined until they have
  // loaded. When it changes, this card is out of date and reads again.
  basis?: string
  // The newest run in the page's history, once that has loaded.
  latestRun?: RecipeRun
  // The page's only schedules were for one time, and have run.
  scheduleDone?: boolean
  class?: string
}> = (props) => {
  const t = useT()
  const activeGraph = useActiveGraphState()
  const statusQuery = useWorkflowStatus(() => props.recipeId)

  createEffect(
    () => props.basis,
    (next, prev) => {
      if (prev !== undefined && next !== undefined && next !== prev)
        void statusQuery.refetch()
    }
  )

  const openChatSession = (sessionId: string, kgId?: string) => {
    const targetKg = kgId || activeGraph().kgID || ""
    requestThread({ graphId: targetKg, sessionId: sessionId || "main" })
  }

  return (
    <Show when={latestQueryData(statusQuery)}>
      {(status) => {
        const s = () => status()
        const ownerName = () => {
          const { agentId, name } = s().owner
          return isMainAgentID(agentId)
            ? mainAgentVisibleName(name, t(msg("Ditto")))
            : name.trim() || agentId
        }
        const ownerThreadId = () => s().owner.mainThreadId?.trim() || "main"
        const destLabel = () =>
          // The server labels the owner's chat with its raw name.
          s().routing.destination.kind === "owner_thread"
            ? ownerName()
            : s().routing.destination.label?.trim() ||
              destinationKindLabel(s().routing.destination.kind, t)

        const lastRun = createMemo(() =>
          newestLastRun(s().lastRun, props.latestRun)
        )
        const openLastRun = () => {
          const lr = lastRun()
          if (!lr) return
          const chatSession = sessionIdFromChatHref(lr.deliveredHref)
          if (chatSession) {
            openChatSession(chatSession, s().kgId)
            return
          }
          props.onSelectRun?.(lr.runId)
        }

        const scheduleSummary = () => {
          const st = s().scheduleState
          const next = s().nextRunAt
          if (st === "active" && next) {
            return t(msg("Active · next {{time}}"), {
              time: fmtShortDateTime(next),
            })
          }
          if (st === "paused" && props.scheduleDone) return t(msg("Finished"))
          if (st === "paused") return t(msg("Paused"))
          if (st === "disabled") return t(msg("Disabled"))
          if (st === "completed" || st === "completed_by_limit")
            return t(msg("Completed"))
          if (st === "active") return t(msg("Scheduled"))
          return t(msg("Runs on demand"))
        }

        const failureStreak = () => {
          const count = s().health.consecutiveFailures
          if (count <= 0) return ""
          return count === 1
            ? t(msg("1 failed run"))
            : t(msg("{{count}} consecutive failures"), { count })
        }

        return (
          <section
            data-testid="workflow-status-card"
            aria-label={t(msg("Workflow status"))}
            class={cn(cardBox, "space-y-3", props.class)}
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h4 class={sectionHeading}>
                <T>Status</T>
              </h4>
              <Show
                when={
                  s().health.consecutiveFailures > 0 || s().health.attention
                }
                fallback={
                  <span class="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <T>Healthy</T>
                  </span>
                }
              >
                <span class="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <Show
                    when={!waitsForCreator(s().health)}
                    fallback={<T>Paused</T>}
                  >
                    {readableRunError(s().health.attentionDetail) ||
                      failureStreak() ||
                      s().health.attention}
                  </Show>
                </span>
              </Show>
            </div>

            <dl class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div class="min-w-0 space-y-1">
                <dt class={helperText}>
                  <T>Owning agent</T>
                </dt>
                <dd class="flex items-center gap-1.5">
                  <Bot
                    size={14}
                    class="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <TextAction
                    data-testid="workflow-status-owner-link"
                    class={wrappingAction}
                    onClick={() => openChatSession(ownerThreadId(), s().kgId)}
                  >
                    {ownerName()}
                  </TextAction>
                </dd>
              </div>

              <div class="min-w-0 space-y-1">
                <dt class={helperText}>
                  <T>Output &amp; wake</T>
                </dt>
                <dd class="space-y-0.5 text-xs text-foreground">
                  <div class="flex items-center gap-1 font-medium">
                    <Send
                      size={12}
                      class="shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>{destLabel()}</span>
                  </div>
                  <Show when={s().routing.destination.kind !== "inbox"}>
                    <p class={helperText}>
                      {wakeModeLabel(s().routing.wake.mode, t)}
                    </p>
                  </Show>
                </dd>
              </div>

              <div class="min-w-0 space-y-1">
                <dt class={helperText}>
                  <T>Schedule</T>
                </dt>
                <dd class="flex items-center gap-1.5 text-xs text-foreground">
                  <Clock
                    size={12}
                    class="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{scheduleSummary()}</span>
                </dd>
              </div>

              <div class="min-w-0 space-y-1">
                <dt class={helperText}>
                  <T>Last run</T>
                </dt>
                <dd>
                  <Show
                    when={lastRun()}
                    fallback={
                      <span class={helperText}>
                        <T>Not run yet</T>
                      </span>
                    }
                  >
                    {(lr) => (
                      <div class="flex flex-wrap items-center gap-1.5">
                        <TextAction
                          data-testid="workflow-status-last-run-btn"
                          class={cn(wrappingAction, "flex-wrap")}
                          onClick={openLastRun}
                        >
                          <StatusBadge status={lr().status} />
                          <Show when={decisionOutcome(lr())}>
                            {(outcome) => (
                              <span
                                class={helperText}
                                data-run-decision={outcome()}
                              >
                                <Show
                                  when={outcome() === "unusable"}
                                  fallback={<T>nothing needed doing</T>}
                                >
                                  <T>no usable decision</T>
                                </Show>
                              </span>
                            )}
                          </Show>
                          <span>
                            {fmtShortDateTime(
                              lr().finishedAt ||
                                lr().startedAt ||
                                lr().createdAt
                            )}
                          </span>
                        </TextAction>
                        <Show when={lr().wokeAgent}>
                          <span
                            data-testid="workflow-status-woke-badge"
                            class="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary"
                          >
                            <T>Woke agent</T>
                          </span>
                        </Show>
                      </div>
                    )}
                  </Show>
                </dd>
              </div>
            </dl>

            <Show when={s().pendingApprovals.length > 0}>
              <div
                data-testid="workflow-status-pending-approvals"
                class={cn(
                  insetBox,
                  "border-amber-500/40 bg-amber-500/5 space-y-2"
                )}
              >
                <p class="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={14} aria-hidden="true" />
                  <T>Waiting for your approval in agent chat</T>
                </p>
                <ul class="space-y-1.5">
                  <For each={s().pendingApprovals}>
                    {(approval) => (
                      <li class="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <span class="font-medium text-foreground">
                            {approval.summary || approval.toolName}
                          </span>
                          <span class="ml-1.5 text-muted-foreground">
                            ({approval.toolName})
                          </span>
                        </div>
                        <SecondaryAction
                          onClick={() => {
                            const sid =
                              sessionIdFromChatHref(approval.chatHref) ||
                              ownerThreadId()
                            openChatSession(sid, s().kgId)
                          }}
                        >
                          <T>Review in chat</T>
                        </SecondaryAction>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>

            <Show when={s().recentFailures.length > 0}>
              <div
                data-testid="workflow-status-recent-failures"
                class={cn(insetBox, "space-y-1.5")}
              >
                <p class="text-xs font-medium text-destructive">
                  <T>Recent failures</T>
                </p>
                <ul class="space-y-1">
                  <For each={s().recentFailures.slice(0, 3)}>
                    {(fail) => (
                      <li class="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span class="line-clamp-6 min-w-0 wrap-anywhere text-muted-foreground">
                          {fmtShortDateTime(fail.finishedAt || fail.createdAt)}
                          <Show when={props.inputsFor?.(fail.runId)}>
                            {(inputs) => <> · {inputs()}</>}
                          </Show>
                          {fail.errorMessage
                            ? ` · ${readableRunError(fail.errorMessage)}`
                            : ""}
                        </span>
                        <Show when={props.onSelectRun}>
                          <TextAction
                            data-run-id={fail.runId}
                            onClick={() => props.onSelectRun?.(fail.runId)}
                          >
                            <T>Inspect</T>
                          </TextAction>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
          </section>
        )
      }}
    </Show>
  )
}
