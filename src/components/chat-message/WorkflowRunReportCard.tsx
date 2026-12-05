import { AlertTriangle, Check, Loader2, Workflow, X } from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { resolveApprovalWithPasskeyRetry } from "@/api/passkeys"
import { approveToolApproval, rejectToolApproval } from "@/api/toolApprovals"
import { StatusBadge } from "@/components/automations/automationsShared"
import {
  ActionRow,
  cardBox,
  cardTitle,
  helperText,
  insetBox,
  PrimaryAction,
  SecondaryAction,
  TextAction,
} from "@/components/workflows/WorkflowActions"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useResolveAutomationAction } from "@/hooks/useAutomations"
import { useResolveRecipeAction } from "@/hooks/useRecipes"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"

const WorkflowRunApprovalItemSchema = z.object({
  source: z.string().default("recipe_action"),
  status: z.string().default("pending"),
  actionId: z.string().optional(),
  approvalId: z.string().optional(),
  runId: z.string().optional().default(""),
  recipeId: z.string().optional(),
  automationId: z.string().optional(),
  workflow: z.string().optional().default(""),
  toolName: z.string().default(""),
  toolTitle: z.string().optional(),
  summary: z.string().optional().default(""),
  tier: z.string().optional(),
  arguments: z.string().optional(),
})

export type WorkflowRunApprovalItem = z.infer<
  typeof WorkflowRunApprovalItemSchema
>

export const WorkflowRunReportSchema = z.object({
  kind: z.literal("workflow_run_report"),
  provenance: z.object({
    recipeId: z.string().optional(),
    automationId: z.string().optional(),
    recipeName: z.string().default(""),
    runId: z.string().default(""),
    trigger: z.string().optional().default("manual"),
    status: z.string().default(""),
    wakeState: z.string().optional(),
    outcome: z.string().optional(),
  }),
  runHref: z.string().optional().default(""),
  runOutput: z.string().optional().default(""),
  wakeReason: z.string().optional(),
  errorMessage: z.string().optional(),
  savedFiles: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  pendingApprovals: z
    .array(WorkflowRunApprovalItemSchema)
    .nullish()
    .transform((v) => v ?? []),
})

export type WorkflowRunReport = z.infer<typeof WorkflowRunReportSchema>

export function parseWorkflowRunReport(
  value: unknown
): WorkflowRunReport | null {
  const result = WorkflowRunReportSchema.safeParse(value)
  return result.success ? result.data : null
}

type ApprovalItemDecision =
  | "pending"
  | "busy"
  | "approved"
  | "rejected"
  | "failed"
  | "error"

function approvalItemKey(item: WorkflowRunApprovalItem, index: number): string {
  return (
    item.actionId ||
    item.approvalId ||
    `${item.source}:${item.toolName}:${index}`
  )
}

/**
 * Inline workflow-run report & approval card rendered right inside the owning
 * agent's chat thread when `get_workflow_run_report` returns a report (e.g. on
 * an approval wake or failure wake). Users can approve or reject parked actions
 * directly in chat without navigating into Settings.
 */
export const WorkflowRunReportCard: Component<{
  report: WorkflowRunReport
}> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  const resolveRecipeAction = useResolveRecipeAction()
  const resolveAutomationAction = useResolveAutomationAction()

  const [decisions, setDecisions] = createSignal<
    ReadonlyMap<string, { state: ApprovalItemDecision; error?: string }>
  >(new Map())

  const itemDecision = (key: string) =>
    decisions().get(key) ?? { state: "pending" as ApprovalItemDecision }

  const setItemDecision = (
    key: string,
    state: ApprovalItemDecision,
    error?: string
  ) => {
    setDecisions((prev) => new Map(prev).set(key, { state, error }))
  }

  const handleDecision = async (
    item: WorkflowRunApprovalItem,
    index: number,
    approve: boolean
  ) => {
    const key = approvalItemKey(item, index)
    if (itemDecision(key).state === "busy") return
    setItemDecision(key, "busy")
    try {
      if (item.source === "recipe_action" && item.actionId) {
        const resolved = await resolveRecipeAction.mutate({
          actionId: item.actionId,
          apply: approve,
          runId: item.runId || props.report.provenance.runId,
        })
        if (approve && resolved?.status === "failed") {
          setItemDecision(
            key,
            "failed",
            t(msg("Approved, but the tool reported an error."))
          )
          return
        }
      } else if (item.source === "automation_action" && item.actionId) {
        const resolved = await resolveAutomationAction.mutate({
          actionId: item.actionId,
          apply: approve,
          runId: item.runId || props.report.provenance.runId,
        })
        if (approve && resolved?.status === "failed") {
          setItemDecision(
            key,
            "failed",
            t(msg("Approved, but the tool reported an error."))
          )
          return
        }
      } else if (item.source === "tool_approval" && item.approvalId) {
        let toolFailedError: string | null = null
        if (approve) {
          const approvalId = item.approvalId
          const res = await resolveApprovalWithPasskeyRetry(
            approvalId,
            async (passkeyProof) => {
              try {
                const data = await approveToolApproval(
                  approvalId,
                  passkeyProof ? { passkeyProof } : undefined
                )
                return { ok: data }
              } catch (err) {
                return {
                  err: err instanceof Error ? err : new Error(String(err)),
                }
              }
            }
          )
          if (res.err) throw res.err
          if (res.ok?.status === "failed") {
            toolFailedError =
              res.ok.error ||
              t(msg("Approved, but the tool reported an error."))
          }
        } else {
          await rejectToolApproval(item.approvalId)
        }
        void queryClient.invalidateQueries({ queryKey: ["workflow-status"] })
        void queryClient.invalidateQueries({ queryKey: ["workflow-runs"] })
        void queryClient.invalidateQueries({ queryKey: ["recipes"] })
        if (toolFailedError) {
          setItemDecision(key, "failed", toolFailedError)
          return
        }
      } else {
        throw new Error(
          t(
            msg("This approval item is not supported or missing an identifier.")
          )
        )
      }
      setItemDecision(key, approve ? "approved" : "rejected")
    } catch (error) {
      const msgText = toUserFacingError(error, t, {
        operation: approve
          ? t(msg("Couldn't approve action"))
          : t(msg("Couldn't reject action")),
      }).message
      setItemDecision(key, "error", msgText)
    }
  }

  const openRun = () => {
    const prov = props.report.provenance
    if (prov.recipeId && prov.runId) {
      openWorkflowTarget({ recipeId: prov.recipeId, runId: prov.runId })
    } else if (prov.automationId && prov.runId) {
      openWorkflowTarget({
        automationId: prov.automationId,
        runId: prov.runId,
      })
    } else if (prov.recipeId) {
      openWorkflowTarget({ recipeId: prov.recipeId })
    } else if (prov.automationId) {
      openWorkflowTarget({ automationId: prov.automationId })
    }
  }

  return (
    <div data-testid="workflow-run-report-card" class={cardBox}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <Workflow
            size={15}
            class="shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span class={cardTitle}>
            {props.report.provenance.recipeName || t(msg("Workflow run"))}
          </span>
          <Show when={props.report.provenance.status}>
            <StatusBadge status={props.report.provenance.status} />
          </Show>
        </div>
        <Show
          when={
            props.report.provenance.recipeId ||
            props.report.provenance.automationId
          }
        >
          <TextAction onClick={openRun}>
            <T>Open run</T>
          </TextAction>
        </Show>
      </div>

      <Show when={props.report.wakeReason}>
        <p class={helperText}>{props.report.wakeReason}</p>
      </Show>

      <Show when={props.report.errorMessage}>
        <div
          role="alert"
          class="flex items-start gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          <AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{props.report.errorMessage}</span>
        </div>
      </Show>

      <Show when={props.report.pendingApprovals.length > 0}>
        <div class="space-y-2" data-testid="workflow-run-report-approvals">
          <p class="text-xs font-medium text-foreground">
            <T>Pending approvals</T>
          </p>
          <For each={props.report.pendingApprovals}>
            {(item, index) => {
              const key = () => approvalItemKey(item, index())
              const dec = () => itemDecision(key())
              return (
                <div class={insetBox} data-testid="workflow-inline-approval">
                  <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
                      <span>
                        {item.summary || item.toolTitle || item.toolName}
                      </span>
                      <span class="text-xs font-normal text-muted-foreground">
                        ({item.toolName})
                      </span>
                    </div>
                    <Show when={item.arguments}>
                      <pre class="max-h-32 overflow-x-auto rounded bg-background/60 p-2 text-[11px] text-muted-foreground">
                        {item.arguments}
                      </pre>
                    </Show>
                  </div>

                  <Show when={dec().state === "error" && dec().error}>
                    <p role="alert" class="mt-2 text-xs text-destructive">
                      {dec().error}
                    </p>
                  </Show>

                  <ActionRow class="mt-2.5" aria-live="polite">
                    <Show
                      when={
                        dec().state !== "approved" &&
                        dec().state !== "rejected" &&
                        dec().state !== "failed"
                      }
                      fallback={
                        <span class="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          <Show
                            when={dec().state === "approved"}
                            fallback={
                              dec().state === "failed" ? (
                                <AlertTriangle
                                  size={13}
                                  class="text-amber-600 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                              ) : (
                                <X size={13} aria-hidden="true" />
                              )
                            }
                          >
                            <Check size={13} aria-hidden="true" />
                          </Show>
                          {dec().state === "approved" ? (
                            <T>Approved</T>
                          ) : dec().state === "failed" ? (
                            dec().error || <T>Action failed</T>
                          ) : (
                            <T>Rejected</T>
                          )}
                        </span>
                      }
                    >
                      <PrimaryAction
                        data-testid="workflow-approval-approve-btn"
                        disabled={dec().state === "busy"}
                        onClick={() => void handleDecision(item, index(), true)}
                      >
                        <Show
                          when={dec().state === "busy"}
                          fallback={<T>Approve</T>}
                        >
                          <Loader2
                            size={14}
                            class="animate-spin motion-reduce:animate-none"
                          />{" "}
                          <T>Working…</T>
                        </Show>
                      </PrimaryAction>
                      <SecondaryAction
                        data-testid="workflow-approval-reject-btn"
                        disabled={dec().state === "busy"}
                        onClick={() =>
                          void handleDecision(item, index(), false)
                        }
                      >
                        <T>Reject</T>
                      </SecondaryAction>
                    </Show>
                  </ActionRow>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
