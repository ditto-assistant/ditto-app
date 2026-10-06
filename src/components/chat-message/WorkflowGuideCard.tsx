import { type Component } from "solid-js"
import { z } from "zod"
import { MessagesSquare } from "lucide-solid"
import { T } from "@/i18n"

/**
 * WorkflowGuideSchema mirrors the backend's workflowGuide (run_workflow on a
 * workflow that runs as a conversation, chatv2-workflow-run.go). The result
 * carries the guide's instructions for the model; the card shows only that
 * the guide has started, never the instructions.
 */
export const WorkflowGuideSchema = z.object({
  kind: z.literal("workflow_guide"),
  recipeId: z.string(),
  recipeName: z.string(),
  description: z.string().optional(),
})

export type WorkflowGuide = z.infer<typeof WorkflowGuideSchema>

/** A quiet marker in the conversation: from here, Ditto is following a guide. */
export const WorkflowGuideCard: Component<{ guide: WorkflowGuide }> = (
  props
) => (
  <div
    class="my-2 flex items-start gap-3 rounded-lg border border-border bg-card p-3"
    data-workflow-guide={props.guide.recipeId}
  >
    <MessagesSquare size={18} class="mt-0.5 shrink-0 text-muted-foreground" />
    <div class="min-w-0">
      <p class="text-xs uppercase tracking-wide text-muted-foreground">
        <T>Guide started</T>
      </p>
      <p class="font-medium break-words">{props.guide.recipeName}</p>
      <p class="mt-0.5 text-sm text-muted-foreground">
        <T>Ditto is following this guide with you in this chat.</T>
      </p>
    </div>
  </div>
)
