import { removesListItem } from "@/lib/doubleClick"
import { Component, createUniqueId, For, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import {
  AutomationSettings,
  CompletedBanner,
  scheduleText,
} from "@/components/automations/AutomationSettings"
import {
  fmtDateTime,
  fmtShortDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { EventTriggersPanel } from "@/components/automations/EventTriggersPanel"
import { sortRuns } from "@/components/recipes/runPresentation"
import {
  useAutomationRuns,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { msg, T, useT } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import { isCompletedByLimit, isOneTimeDone } from "./runBudget"
import {
  ActionRow,
  cardBox,
  DeleteAction,
  itemTitle,
  SecondaryAction,
  sectionHeading,
  sectionStack,
  TextAction,
} from "./WorkflowActions"
import { attentionFor, waitsForCreator } from "./workflowAttention"
import { WorkflowAttentionBanner } from "./WorkflowAttentionBadges"

type Actions = {
  writable: boolean
  // A run of the workflow, and a run of the schedule itself.
  onSelectRun: (runId: string) => void
  onSelectScheduleRun?: (automationId: string, runId: string) => void
  // Given only when the workflow has several schedules. With one, the page's
  // own Edit and Delete cover it.
  onEdit?: (automation: Automation) => void
  onRemove?: (automation: Automation) => void
}

const ScheduleCard: Component<Actions & { automation: Automation }> = (
  props
) => {
  const t = useT()
  const titleId = createUniqueId()
  const a = () => props.automation
  const setEnabled = useSetAutomationEnabled()
  const runs = useAutomationRuns(() => props.automation.id)
  // A schedule's runs start the workflow's runs, which the page lists. One
  // that failed before that is in no other list.
  const notStarted = () =>
    sortRuns(
      (latestQueryData(runs)?.runs ?? []).filter(
        (r) => !r.recipeRunId && r.status === "failed"
      ),
      "newest",
      (r) => r.createdAt
    )
  const writable = () => props.writable && !waitsForCreator(a())
  // One-time and finished schedules have nothing to pause.
  const canPause = () =>
    writable() &&
    a().status !== "draft" &&
    a().triggerType !== "once" &&
    !isCompletedByLimit(a())
  const setOn = (enabled: boolean) =>
    void setEnabled.mutate({ id: a().id, enabled }).catch(() => undefined)

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      data-schedule-id={a().id}
      class={cn("flex flex-col gap-3", cardBox)}
    >
      <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div class="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-2">
          <span id={titleId} class={cn("break-words", itemTitle)}>
            {scheduleText(a(), t)}
          </span>
          <Show
            when={
              !a().enabled && !isCompletedByLimit(a()) && !attentionFor(a())
            }
          >
            <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              <Show when={isOneTimeDone(a())} fallback={<T>paused</T>}>
                <T>Finished</T>
              </Show>
            </span>
          </Show>
        </div>
        <ActionRow class="shrink-0">
          <Show when={canPause()}>
            <SecondaryAction
              disabled={setEnabled.isPending}
              aria-describedby={titleId}
              onClick={() => setOn(!a().enabled)}
            >
              <Show when={a().enabled} fallback={<T>Resume</T>}>
                <T>Pause</T>
              </Show>
            </SecondaryAction>
          </Show>
          <Show when={writable() && !!props.onEdit}>
            <SecondaryAction
              aria-describedby={titleId}
              onClick={() => props.onEdit?.(a())}
            >
              <T>Edit</T>
            </SecondaryAction>
          </Show>
          <Show when={writable() && !!props.onRemove}>
            <DeleteAction
              ref={removesListItem}
              title={t(msg("Remove schedule"))}
              aria-label={t(msg("Remove schedule"))}
              aria-describedby={titleId}
              onClick={() => props.onRemove?.(a())}
            />
          </Show>
        </ActionRow>
      </div>

      <CompletedBanner
        automation={a()}
        finalRunId={a().finalRecipeRunId ?? ""}
        onSelectRun={props.onSelectRun}
      />
      {/* Why it needs you, with the error and the one action that fixes it. */}
      <WorkflowAttentionBanner
        automation={a()}
        onResume={canPause() ? () => setOn(true) : undefined}
      />

      <AutomationSettings automation={a()} ofWorkflow />

      <Show when={a().triggerType === "event"}>
        <EventTriggersPanel
          automation={a()}
          writable={writable()}
          onSelectRun={(runId) => props.onSelectScheduleRun?.(a().id, runId)}
        />
      </Show>

      <Show when={notStarted().length > 0}>
        <div class="flex flex-col gap-2" data-testid="schedule-not-started">
          <p class="text-xs text-muted-foreground">
            <T>Scheduled runs that couldn't start:</T>
          </p>
          <ul class="flex flex-col gap-2">
            <For each={notStarted().slice(0, 3)} keyed={(run) => run.id}>
              {(run) => (
                <li>
                  <TextAction
                    data-run-id={run().id}
                    onClick={() =>
                      props.onSelectScheduleRun?.(a().id, run().id)
                    }
                  >
                    <StatusBadge status={run().status} />
                    <time
                      datetime={run().createdAt}
                      title={fmtDateTime(run().createdAt)}
                    >
                      {fmtShortDateTime(run().createdAt)}
                    </time>
                  </TextAction>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  )
}

/** When a workflow runs by itself, on its own page: one card per schedule. */
export const WorkflowSchedules: Component<
  Actions & { schedules: Automation[] }
> = (props) => (
  <Show when={props.schedules.length > 0}>
    <section class={sectionStack} data-testid="workflow-schedules">
      <h4 class={sectionHeading}>
        <Show when={props.schedules.length > 1} fallback={<T>Schedule</T>}>
          <T>Schedules</T>
        </Show>
      </h4>
      <For each={props.schedules} keyed={(schedule) => schedule.id}>
        {(schedule) => (
          <ScheduleCard
            automation={schedule()}
            writable={props.writable}
            onSelectRun={props.onSelectRun}
            onSelectScheduleRun={props.onSelectScheduleRun}
            onEdit={props.schedules.length > 1 ? props.onEdit : undefined}
            onRemove={props.schedules.length > 1 ? props.onRemove : undefined}
          />
        )}
      </For>
    </section>
  </Show>
)
