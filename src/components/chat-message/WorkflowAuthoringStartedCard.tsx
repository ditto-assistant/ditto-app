import type { Component } from "solid-js"
import { Show } from "solid-js"
import { z } from "zod"
import { Workflow } from "@/components/shell/AppIcons"
import { T } from "@/i18n"

// A receipt, not a live status view: older chat records stay unchanged when
// the operation finishes, and the agent posts the result in a new turn.
export const WorkflowAuthoringStartedSchema = z.object({
  kind: z.literal("workflow_authoring_started"),
  status: z.literal("queued"),
  operation: z.enum(["create", "update"]),
  operation_id: z.string().uuid(),
})

type WorkflowAuthoringStarted = z.infer<typeof WorkflowAuthoringStartedSchema>

export const WorkflowAuthoringStartedCard: Component<{
  receipt: WorkflowAuthoringStarted
}> = (props) => (
  <div class="my-2 rounded-lg border border-border bg-card p-3">
    <div class="flex items-start gap-3">
      <Workflow
        size={18}
        class="mt-0.5 shrink-0 text-primary"
        aria-hidden="true"
      />
      <div class="min-w-0">
        <p class="text-sm font-medium">
          <Show
            when={props.receipt.operation === "update"}
            fallback={<T>Workflow requested</T>}
          >
            <T>Workflow update requested</T>
          </Show>
        </p>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            Ditto will follow up here and send a notification when it finishes.
          </T>
        </p>
      </div>
    </div>
  </div>
)
