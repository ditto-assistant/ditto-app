import { CalendarClock, ChevronRight } from "lucide-solid"
import { Component, createMemo, For, Match, Show, Switch } from "solid-js"
import {
  fmtShortDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import {
  useAutomationsList,
  useMainAutomationsList,
} from "@/hooks/useAutomations"
import { useRecipesList } from "@/hooks/useRecipes"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import {
  type AgentWorkflowStateTone,
  buildAgentOwnedWorkflows,
} from "./agentOwnedWorkflows"
import { openWorkflowTarget } from "./workflowNavigation"
import { LastRunDecision } from "./LastRunDecision"

function validShortRunTime(value: string | null): string | null {
  if (!value || Number.isNaN(Date.parse(value))) return null
  return fmtShortDateTime(value)
}

function stateBadgeClass(tone: AgentWorkflowStateTone): string {
  switch (tone) {
    case "active":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    case "completed":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    case "warning":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300"
    case "critical":
      return "bg-destructive/15 text-destructive"
    case "paused":
    case "disabled":
    default:
      return "bg-muted text-muted-foreground"
  }
}

/**
 * Read-only Workflows list for an agent's chat details panel. Uses the
 * existing recipes and automations list queries and links directly to each
 * workflow without exposing mutation controls (run, pause, or delete).
 */
export const AgentPanelWorkflows: Component<{
  agentId: string
  isMain?: boolean
  onNavigate?: () => void
}> = (props) => {
  const t = useT()
  const recipesQ = useRecipesList()
  const automationsQ = useAutomationsList()
  const mainAutomationsQ = useMainAutomationsList()

  const recipesList = () => queryData(recipesQ)?.recipes
  const automationsList = () => queryData(automationsQ)?.automations
  const mainAutomationsList = () => queryData(mainAutomationsQ)?.automations

  const workflows = createMemo(() => {
    const recipes = recipesList()
    const automations = automationsList()
    const mainAutomations = mainAutomationsList()
    if (!recipes || !automations || !mainAutomations) return []
    return buildAgentOwnedWorkflows({
      agentId: props.agentId,
      isMain: props.isMain,
      recipes,
      automations,
      mainAutomations,
      t,
    })
  })

  const isError = () =>
    (recipesQ.isError && recipesList() === undefined) ||
    (automationsQ.isError && automationsList() === undefined) ||
    (mainAutomationsQ.isError && mainAutomationsList() === undefined)
  const isLoading = () =>
    !isError() &&
    ((recipesQ.isPending && recipesList() === undefined) ||
      (automationsQ.isPending && automationsList() === undefined) ||
      (mainAutomationsQ.isPending && mainAutomationsList() === undefined))

  return (
    <div data-testid="agent-panel-workflows">
      <Switch>
        <Match when={isError()}>
          <div class="chat-contact-empty">
            <span aria-hidden="true">
              <CalendarClock size={20} />
            </span>
            <strong>
              <T>Workflows could not be loaded</T>
            </strong>
            <p>
              <T>Try again when the Ditto connection is available.</T>
            </p>
          </div>
        </Match>
        <Match when={isLoading()}>
          <div class="chat-contacts__state" role="status">
            <T>Loading workflows...</T>
          </div>
        </Match>
        <Match when={workflows().length === 0}>
          <div class="chat-contact-empty">
            <span aria-hidden="true">
              <CalendarClock size={20} />
            </span>
            <strong>
              <T>No workflows yet</T>
            </strong>
            <p>
              <T>Workflows owned by this agent will appear here.</T>
            </p>
          </div>
        </Match>
        <Match when={workflows().length > 0}>
          <ul
            class="chat-contact-workflows"
            aria-label={t(msg("Owned workflows"))}
          >
            <For each={workflows()}>
              {(item) => {
                const runTime = () => validShortRunTime(item.runState.lastRunAt)
                return (
                  <li>
                    <a
                      href={item.href}
                      class="chat-contact-workflow"
                      data-testid={`agent-panel-workflow-${item.id}`}
                      onClick={(event) => {
                        if (
                          event.defaultPrevented ||
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        ) {
                          return
                        }
                        event.preventDefault()
                        openWorkflowTarget(item.target)
                        props.onNavigate?.()
                      }}
                    >
                      <span
                        class="chat-contact-workflow__icon"
                        aria-hidden="true"
                      >
                        <CalendarClock size={16} />
                      </span>
                      <span class="chat-contact-workflow__body">
                        <span class="chat-contact-workflow__header">
                          <strong class="chat-contact-workflow__name">
                            {item.name}
                          </strong>
                          <span
                            data-testid="agent-panel-workflow-state"
                            class={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${stateBadgeClass(item.stateTone)}`}
                          >
                            {item.stateLabel}
                          </span>
                        </span>
                        <span
                          data-testid="agent-panel-workflow-schedule"
                          class="chat-contact-workflow__schedule"
                        >
                          {item.scheduleLabel}
                        </span>
                        <span
                          data-testid="agent-panel-workflow-last-run"
                          class="chat-contact-workflow__run"
                        >
                          <Show
                            when={item.runState.status}
                            fallback={
                              <span class="text-muted-foreground">
                                <T>Not run yet</T>
                              </span>
                            }
                          >
                            <Show
                              when={item.decision}
                              fallback={
                                <Show
                                  when={item.foundNothing}
                                  fallback={
                                    <>
                                      <span>
                                        <T>Last run</T>
                                      </span>
                                      <StatusBadge
                                        status={item.runState.status}
                                      />
                                    </>
                                  }
                                >
                                  <span data-run-outcome="empty">
                                    <T>Last run found nothing</T>
                                  </span>
                                </Show>
                              }
                            >
                              {(outcome) => (
                                <LastRunDecision outcome={outcome()} />
                              )}
                            </Show>
                            <Show when={runTime()}>
                              {(time) => (
                                <time datetime={item.runState.lastRunAt!}>
                                  {time()}
                                </time>
                              )}
                            </Show>
                          </Show>
                          <Show when={item.needsApproval}>
                            <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                              <T>Needs approval</T>
                            </span>
                          </Show>
                        </span>
                      </span>
                      <ChevronRight
                        size={14}
                        class="chat-contact-workflow__chevron shrink-0"
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                )
              }}
            </For>
          </ul>
        </Match>
      </Switch>
    </div>
  )
}
