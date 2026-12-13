import type { Component } from "solid-js"
import { Match, Show, Switch } from "solid-js"
import { z } from "zod"
import { RotateCcw, Workflow } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { msg, T, useT } from "@/i18n"

// A receipt, not a live status view: older chat records stay unchanged when
// the operation finishes, and the agent posts the result in a new turn.
export const WorkflowAuthoringStartedSchema = z.object({
  kind: z.literal("workflow_authoring_started"),
  status: z.enum([
    "queued",
    "running",
    "completed",
    "failed",
    "outcome_unknown",
  ]),
  operation: z.enum(["create", "update"]),
  operation_id: z.string().uuid(),
})

type WorkflowAuthoringStarted = z.infer<typeof WorkflowAuthoringStartedSchema>

export const WorkflowAuthoringStartedCard: Component<{
  receipt: WorkflowAuthoringStarted
}> = (props) => {
  const compose = useOptionalComposeContext()
  const t = useT()
  const canRetry = () => Boolean(compose) && props.receipt.status === "failed"
  const handleTryAgain = () => {
    if (!compose) return
    const prompt =
      props.receipt.operation === "update"
        ? t(msg("Try that workflow update again."))
        : t(msg("Try creating that workflow again."))
    const existing = compose.message()
    if (!existing.trim()) {
      compose.setMessage(prompt)
    } else if (!existing.split("\n").some((line) => line.trim() === prompt)) {
      compose.appendToMessage(`\n${prompt}`)
    }
    compose.focusMainInput()
  }

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-3">
      <div class="flex items-start gap-3">
        <Workflow
          size={18}
          class="mt-0.5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div class="min-w-0">
          <p class="text-sm font-medium">
            <Switch
              fallback={
                <Show
                  when={props.receipt.operation === "update"}
                  fallback={<T>Workflow requested</T>}
                >
                  <T>Workflow update requested</T>
                </Show>
              }
            >
              <Match when={props.receipt.status === "running"}>
                <T>Workflow in progress</T>
              </Match>
              <Match when={props.receipt.status === "completed"}>
                <T>Workflow request finished</T>
              </Match>
              <Match when={props.receipt.status === "failed"}>
                <T>Workflow request failed</T>
              </Match>
              <Match when={props.receipt.status === "outcome_unknown"}>
                <T>Workflow outcome unconfirmed</T>
              </Match>
            </Switch>
          </p>
          <p class="mt-1 text-sm text-muted-foreground">
            <Switch
              fallback={
                <T>
                  Ditto will follow up here and send a notification when it
                  finishes.
                </T>
              }
            >
              <Match when={props.receipt.status === "running"}>
                <T>
                  Ditto is preparing this workflow and will follow up here when
                  it finishes.
                </T>
              </Match>
              <Match when={props.receipt.status === "completed"}>
                <T>
                  Ditto has finished this request. Check the follow-up in this
                  chat for the result.
                </T>
              </Match>
              <Match when={props.receipt.status === "failed"}>
                <T>
                  Ditto could not prepare this workflow. Nothing was saved or
                  changed. Check the follow-up in this chat or try again.
                </T>
              </Match>
              <Match when={props.receipt.status === "outcome_unknown"}>
                <T>
                  The request was interrupted and its outcome is unconfirmed.
                  Check this chat for an update before trying again.
                </T>
              </Match>
            </Switch>
          </p>
          <Show when={canRetry()}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="mt-2.5 min-h-11 gap-1.5"
              onClick={handleTryAgain}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <T>Try again</T>
            </Button>
          </Show>
        </div>
      </div>
    </div>
  )
}
