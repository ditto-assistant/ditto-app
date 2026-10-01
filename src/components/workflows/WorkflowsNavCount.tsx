import { type Component, Show } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useUnseenWorkflowRecommendationCount } from "@/hooks/useWorkflowRecommendations"
import { msg, useT } from "@/i18n"

/**
 * The quiet count of new suggested workflows on the Workflows nav item. A
 * light signal, not a push: a muted number, only when there are open
 * suggestions the person hasn't seen, gone once they open Workflows.
 */
export const SettingsNavCount: Component<{ tab: SettingsSurfaceTab }> = (
  props
) => (
  <Show when={props.tab === "workflows"}>
    <WorkflowsNavCount />
  </Show>
)

const WorkflowsNavCount: Component = () => {
  const t = useT()
  const count = useUnseenWorkflowRecommendationCount()
  return (
    <Show when={count() > 0}>
      <span
        class="settings-nav-count ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums leading-none text-muted-foreground"
        data-workflows-nav-count
      >
        <span aria-hidden="true">{count()}</span>
        <span class="sr-only">
          {count() === 1
            ? t(msg(", 1 suggested workflow"))
            : t(msg(", {{count}} suggested workflows"), { count: count() })}
        </span>
      </span>
    </Show>
  )
}
