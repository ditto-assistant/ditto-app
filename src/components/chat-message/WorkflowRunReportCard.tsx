import { AlertTriangle, Check, Loader2, Workflow, X } from "lucide-solid"
import { Component, createSignal, flush, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { resolveApprovalWithPasskeyRetry } from "@/api/passkeys"
import { NOT_SHOWN } from "@/api/chatToolApprovals"
import {
  closedToolApprovalText,
  OUTCOME_UNKNOWN,
  toolApprovalRefusal,
} from "./toolApprovalNotices"
import { getErrorCode } from "@/types/errors"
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
import {
  closeListedApproval,
  outcomeIsUnknown,
} from "@/hooks/useNotificationInbox"
import { useResolveRecipeAction } from "@/hooks/useRecipes"
import { useAuth } from "@/hooks/useAuth"
import { restoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import {
  type WorkflowRunApprovalItem,
  type WorkflowRunReport,
} from "./workflowRunReportCardProtocol"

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
  const { user } = useAuth()
  const resolveRecipeAction = useResolveRecipeAction()
  const resolveAutomationAction = useResolveAutomationAction()

  const [decisions, setDecisions] = createSignal<
    ReadonlyMap<string, { state: ApprovalItemDecision; error?: string }>
  >(new Map())

  const rows = new Map<string, HTMLElement>()

  // A decision belongs to the person who made it, whoever is signed in when its
  // answer comes.
  const mine = (key: string, uid = user()?.uid) => `${uid ?? ""}:${key}`

  const itemDecision = (key: string) =>
    decisions().get(mine(key)) ?? { state: "pending" as ApprovalItemDecision }

  const setItemDecision = (
    key: string,
    uid: string | undefined,
    state: ApprovalItemDecision,
    error?: string
  ) => {
    setDecisions((prev) => new Map(prev).set(mine(key, uid), { state, error }))
  }

  const handleDecision = async (
    item: WorkflowRunApprovalItem,
    index: number,
    approve: boolean
  ) => {
    if (itemDecision(approvalItemKey(item, index)).state === "busy") return
    // The answer is this person's, whoever is signed in when it comes.
    const uid = user()?.uid
    const key = approvalItemKey(item, index)
    const row = rows.get(key)
    const hadFocus = !!row?.contains(document.activeElement)
    setItemDecision(key, uid, "busy")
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
            uid,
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
            uid,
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
                // The report has no row with a mark.
                const data = await approveToolApproval(approvalId, {
                  shownMark: NOT_SHOWN,
                  passkeyProof,
                })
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
          setItemDecision(key, uid, "failed", toolFailedError)
          return
        }
      } else {
        throw new Error(
          t(
            msg("This approval item is not supported or missing an identifier.")
          )
        )
      }
      setItemDecision(key, uid, approve ? "approved" : "rejected")
    } catch (error) {
      const refusal = toolApprovalRefusal(t, getErrorCode(error))
      const msgText =
        refusal?.notRun ??
        toUserFacingError(error, t, {
          operation: approve
            ? t(msg("Couldn't approve action"))
            : t(msg("Couldn't reject action")),
        }).message
      const code = getErrorCode(error)
      if (code && uid && item.approvalId && refusal?.closed)
        closeListedApproval(item.approvalId, code, uid)
      setItemDecision(key, uid, refusal?.closed ? "failed" : "error", msgText)
    } finally {
      // The buttons are disabled meanwhile or go, and the focus with them. It
      // stays where the person has put it since.
      flush()
      if (hadFocus)
        restoreFocusIfDropped(
          row?.querySelector<HTMLElement>("[data-workflow-approval-outcome]"),
          { preventScroll: true }
        )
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
              // A report from the history still lists a call that may have run.
              const dec = () =>
                item.source === "tool_approval" &&
                outcomeIsUnknown(user()?.uid, item.approvalId)
                  ? {
                      state: "failed" as ApprovalItemDecision,
                      error: closedToolApprovalText(t, OUTCOME_UNKNOWN),
                    }
                  : itemDecision(key())
              return (
                <div
                  ref={(el: HTMLElement) => rows.set(key(), el)}
                  class={insetBox}
                  data-testid="workflow-inline-approval"
                >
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
                    <p
                      role="alert"
                      tabindex="-1"
                      data-workflow-approval-outcome
                      class="mt-2 rounded-sm text-xs text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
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
                        <span
                          tabindex="-1"
                          data-workflow-approval-outcome
                          class="inline-flex items-start gap-1 rounded-sm text-xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Show
                            when={dec().state === "approved"}
                            fallback={
                              dec().state === "failed" ? (
                                <AlertTriangle
                                  size={13}
                                  class="mt-px shrink-0 text-amber-600 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                              ) : (
                                <X
                                  size={13}
                                  class="shrink-0"
                                  aria-hidden="true"
                                />
                              )
                            }
                          >
                            <Check
                              size={13}
                              class="shrink-0"
                              aria-hidden="true"
                            />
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
