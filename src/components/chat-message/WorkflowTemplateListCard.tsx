import { queryData } from "@/lib/queryData"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import {
  TemplateEnhancementSchema,
  TemplateRequirementSchema,
  type WorkflowTemplateOffer,
} from "@/api/workflowTemplates"
import { Button } from "@/components/ui/button"
import { ChevronRight, Loader2, Sparkles } from "@/components/shell/AppIcons"
import { ConnectAppButton } from "@/components/workflows/ConnectAppButton"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { Plural, T } from "@/i18n"
import {
  RecipeApprovalCard,
  type RecipeApprovalProposal,
} from "./RecipeApprovalCard"

/**
 * WorkflowTemplateListSchema mirrors the backend list_workflow_templates result
 * (pkg/api/v2/chatv2-workflow-templates.go): a short list of starter
 * workflows, each marked ready or with the apps it still needs.
 */
export const WorkflowTemplateListSchema = z.object({
  kind: z.literal("workflow_template_list"),
  query: z.string().nullish(),
  templates: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      description: z.string(),
      category: z.string(),
      apps: z.array(z.string()).nullish(),
      steps: z.number().default(0),
      schedule: z.string().nullish(),
      ready: z.boolean(),
      missing: z.array(TemplateRequirementSchema).nullish(),
      enhancements: z.array(TemplateEnhancementSchema).nullish(),
    })
  ),
  total: z.number().default(0),
})
export type WorkflowTemplateList = z.infer<typeof WorkflowTemplateListSchema>

const browserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

/** The same card create_workflow returns, built from a live template offer. */
function proposalFromOffer(o: WorkflowTemplateOffer): RecipeApprovalProposal {
  return {
    kind: "recipe_proposal",
    status: "awaiting_confirmation",
    spec: o.spec,
    schedule: o.schedule
      ? {
          runMode: "cron",
          cronExpr: o.schedule.cronExpr,
          timezone: browserTimezone(),
          recurring: true,
        }
      : null,
    templateId: o.id,
    missing: o.missing,
    enhancements: o.enhancements,
  }
}

/**
 * The template picker in chat. Picking one opens it right here — its steps,
 * any app to connect, its inputs, and Create workflow — with no model
 * round trip and no trip to another screen.
 */
export const WorkflowTemplateListCard: Component<{
  list: WorkflowTemplateList
  toolCallId?: string
}> = (props) => {
  const offersQ = useWorkflowTemplates()
  // Live readiness beats the snapshot in the tool result: the person may have
  // connected an app since.
  const offers = createMemo(
    () => new Map((queryData(offersQ)?.templates ?? []).map((o) => [o.id, o]))
  )
  const [openId, setOpenId] = createSignal("")

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-3">
      <div class="flex items-center gap-2 px-1 pb-2">
        <Sparkles size={16} class="text-primary" />
        <h3 class="text-sm font-medium">
          <T>Workflow templates</T>
        </h3>
      </div>
      <ul class="flex flex-col divide-y divide-border">
        <For each={props.list.templates}>
          {(item) => {
            const offer = () => offers().get(item.id)
            const ready = () => offer()?.ready ?? item.ready
            const missing = () => offer()?.missing ?? item.missing ?? []
            const isOpen = () => openId() === item.id
            return (
              <li class="py-2">
                <div class="flex items-start gap-3 px-1">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span class="text-sm font-medium">{item.label}</span>
                      <For each={item.apps ?? []}>
                        {(app) => (
                          <span
                            class={[
                              "rounded px-1.5 py-0.5 text-[10px] font-medium",
                              {
                                "bg-primary/10 text-primary": ready(),
                                "bg-amber-500/10 text-amber-700 dark:text-amber-300":
                                  !ready(),
                              },
                            ]}
                          >
                            {app}
                          </span>
                        )}
                      </For>
                    </div>
                    <p class="line-clamp-2 text-xs text-muted-foreground">
                      {item.description}
                    </p>
                    <p class="mt-0.5 text-[11px] text-muted-foreground/80">
                      <Plural n={item.steps} one="1 step" other="{n} steps" />
                      <Show when={item.schedule}>{(s) => <> · {s()}</>}</Show>
                    </p>
                    <Show when={!ready()}>
                      <div class="mt-1.5 flex flex-wrap gap-1.5">
                        <For each={missing()}>
                          {(req) => (
                            <ConnectAppButton requirement={req} size="xs" />
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                  <div class="flex shrink-0 flex-col items-end gap-1.5">
                    <Button
                      size="sm"
                      variant={isOpen() ? "outline" : "default"}
                      class="h-7"
                      onClick={() => setOpenId(isOpen() ? "" : item.id)}
                    >
                      <Show when={isOpen()} fallback={<T>Set up</T>}>
                        <T>Close</T>
                      </Show>
                      <ChevronRight
                        size={14}
                        class={[
                          "transition-transform",
                          { "rotate-90": isOpen() },
                        ]}
                      />
                    </Button>
                  </div>
                </div>
                <Show when={isOpen()}>
                  <Show
                    when={offer()}
                    fallback={
                      <p class="flex items-center gap-1.5 px-1 pt-2 text-xs text-muted-foreground">
                        <Loader2 size={12} class="animate-spin" />
                        <T>Loading the template…</T>
                      </p>
                    }
                  >
                    {(o) => (
                      <RecipeApprovalCard
                        proposal={proposalFromOffer(o())}
                        idempotencyKey={
                          props.toolCallId
                            ? `${props.toolCallId}:${item.id}`
                            : undefined
                        }
                        recordToChat={false}
                      />
                    )}
                  </Show>
                </Show>
              </li>
            )
          }}
        </For>
      </ul>
      <Show when={props.list.total > props.list.templates.length}>
        <p class="px-1 pt-2 text-xs text-muted-foreground">
          <T>
            There are more. Ask for a kind, like “email templates” or “GitHub
            workflows”.
          </T>
        </p>
      </Show>
    </div>
  )
}
