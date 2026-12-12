import { type Component, Show } from "solid-js"
import { Workflow } from "@/components/shell/AppIcons"
import { triggerLabel } from "@/components/recipes/recipeLabels"
import { useRecipe } from "@/hooks/useRecipes"
import { T, useT } from "@/i18n"
import { notificationGraphId } from "@/lib/notificationPresence"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { cn } from "@/lib/utils"
import type { WorkflowQuestionDelivery } from "@/lib/workflowQuestion"
import { InlineRunStatus } from "./InlineRunStatus"
import { cardBox, cardTitle } from "./WorkflowActions"

/** A scheduled run has no Run now card to host its question. */
export const WorkflowQuestionCard: Component<{
  delivery: WorkflowQuestionDelivery
  timestamp: Date
}> = (props) => {
  const t = useT()
  const recipe = useRecipe(() => props.delivery.recipeId)
  const name = () => {
    const q = props.delivery
    const r = untrackedQueryData(recipe)
    if (
      r?.id === q.recipeId &&
      r.userId === q.userId &&
      notificationGraphId(r.kgId ?? "", r.userId) ===
        notificationGraphId(q.kgId, q.userId)
    )
      return r.name
  }
  const when = () => new Date(props.timestamp)
  return (
    <section
      class={cn(cardBox, "my-3 w-full max-w-2xl self-start break-words")}
    >
      <div class="flex items-center gap-2 text-sm text-muted-foreground">
        <Workflow size={16} class="shrink-0" aria-hidden="true" />
        {t(triggerLabel(props.delivery.trigger))}
        <Show when={Number.isFinite(when().getTime())}>
          <span aria-hidden="true">·</span>
          <time datetime={when().toISOString()}>
            {when().toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </time>
        </Show>
      </div>
      <h3 class={cn(cardTitle, "mt-1")}>
        <Show when={name()} fallback={<T>Workflow</T>}>
          {name()}
        </Show>
      </h3>
      <InlineRunStatus
        recipeId={props.delivery.recipeId}
        runId={props.delivery.runId}
        delivery={props.delivery}
      />
    </section>
  )
}
