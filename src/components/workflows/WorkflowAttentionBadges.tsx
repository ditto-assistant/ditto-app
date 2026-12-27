import { TriangleAlert } from "lucide-solid"
import { Component, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { T, useT } from "@/i18n"
import { AddCreditsAction, SpendingLimitsAction } from "./AddCreditsAction"
import { attentionFor } from "./workflowAttention"

const toneText = {
  critical: "text-red-600 dark:text-red-400",
  warning: "text-amber-600 dark:text-amber-400",
}
const toneFill = {
  critical: "bg-red-500/15",
  warning: "bg-amber-500/15",
}
const toneBorder = {
  critical: "border-red-500/40 bg-red-500/10",
  warning: "border-amber-500/40 bg-amber-500/10",
}

/** A list-row chip saying why this workflow needs its owner, if it does. */
export const WorkflowAttentionChip: Component<{ automation: Automation }> = (
  props
) => {
  const t = useT()
  const attention = () => attentionFor(props.automation)
  return (
    <Show when={attention()}>
      {(a) => (
        <span
          class={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${toneFill[a().tone]} ${toneText[a().tone]}`}
        >
          {t(a().chip)}
        </span>
      )}
    </Show>
  )
}

/**
 * The full explanation, for the workflow's own page: what happened, the error
 * behind it, and the one action that moves it forward.
 */
export const WorkflowAttentionBanner: Component<{
  automation: Automation
  /** Omitted when the viewer cannot change the workflow. */
  onResume?: () => void
}> = (props) => {
  const t = useT()
  const attention = () => attentionFor(props.automation)
  return (
    <Show when={attention()}>
      {(a) => (
        <div
          role="status"
          class={`flex items-start gap-3 rounded-lg border p-3 ${toneBorder[a().tone]}`}
        >
          <TriangleAlert
            size={16}
            class={`mt-0.5 shrink-0 ${toneText[a().tone]}`}
          />
          <div class="min-w-0 flex-1">
            <p class="text-sm">
              {t(a().summary, { count: props.automation.consecutiveFailures })}
            </p>
            <Show when={a().detail}>
              <pre class="mt-2 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-background/60 p-2 text-xs text-muted-foreground">
                {a().detail}
              </pre>
            </Show>
          </div>
          <Show when={a().resumable && props.onResume}>
            <Button size="sm" variant="outline" onClick={props.onResume}>
              <T>Resume</T>
            </Button>
          </Show>
          <Show when={a().restore === "credits"}>
            <AddCreditsAction />
          </Show>
          <Show when={a().restore === "spend_limit"}>
            <SpendingLimitsAction />
          </Show>
        </div>
      )}
    </Show>
  )
}
