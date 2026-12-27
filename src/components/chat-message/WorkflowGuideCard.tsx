import { type Component } from "solid-js"
import { MessagesSquare } from "lucide-solid"
import { T } from "@/i18n"
import { type WorkflowGuide } from "./workflowGuideCardProtocol"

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
