import { type Component, Show } from "solid-js"
import type { DecisionOutcome } from "@/api/recipes"
import { T } from "@/i18n"

/**
 * A workflow row's last-run words when its decision step is why the run has
 * nothing to show. "No usable decision" is worth a look (nothing that
 * depended on it ran); "nothing needed doing" is the decision working. Both
 * say something different from "found nothing".
 */
export const LastRunDecision: Component<{ outcome: DecisionOutcome }> = (
  props
) => (
  <Show
    when={props.outcome === "unusable"}
    fallback={
      <span data-run-decision="no_action">
        <T>Last run decided nothing needed doing</T>
      </span>
    }
  >
    <span
      data-run-decision="unusable"
      class="text-[var(--status-warning,var(--muted-foreground))]"
    >
      <T>Last run had no usable decision</T>
    </span>
  </Show>
)
