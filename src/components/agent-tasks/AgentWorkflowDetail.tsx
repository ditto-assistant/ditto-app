import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Coins,
  Cpu,
  Layers,
  StopCircle,
} from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import { isWorkflowRunning } from "@/hooks/useAgentWorkflows"
import { msg, T, useT, Var } from "@/i18n"
import { CollapsibleSection, CollapsibleText } from "./CollapsibleSection"
import { WorkflowStatusBadge } from "./AgentWorkflowCard"
import { StatusBadge } from "./StatusBadge"
import { type WorkflowPart, workflowParts } from "./workflowParts"

interface AgentWorkflowDetailProps {
  workflow: AgentWorkflow
  canMutate: boolean
  onBack: () => void
  onApprove: (workflowId: string) => Promise<void>
  onCancel: (workflowId: string) => Promise<void>
  onSelectJob?: (jobId: string) => void
}

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

function StatCard(props: { label: string; value: string; icon?: any }) {
  return (
    <div class="rounded-lg border border-border bg-muted/30 px-3 py-2">
      <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <Show when={props.icon}>{props.icon}</Show>
        {props.label}
      </div>
      <div class="mt-0.5 text-[13px] font-medium text-foreground">
        {props.value}
      </div>
    </div>
  )
}

/** What the part has cost, or the estimate until that is known. */
function PartCost(props: { part: WorkflowPart }) {
  const estimate = () =>
    props.part.status === "not_started"
      ? undefined
      : props.part.task.estimate?.costMillicents
  return (
    <Show
      when={props.part.spentMillicents != null}
      fallback={
        <Show when={estimate() != null}>
          <span class="shrink-0 text-[11px] text-muted-foreground">
            <T>
              est. <Var>{formatCost(estimate() ?? 0)}</Var>
            </T>
          </span>
        </Show>
      }
    >
      <span class="shrink-0 text-[11px] text-muted-foreground">
        <T>
          <Var>{formatCost(props.part.spentMillicents ?? 0)}</Var> spent
        </T>
      </span>
    </Show>
  )
}

export function AgentWorkflowDetail(props: AgentWorkflowDetailProps) {
  const t = useT()
  const [acting, setActing] = createSignal(false)
  const isRunning = () => isWorkflowRunning(props.workflow.status)
  const isAwaitingApproval = () => props.workflow.status === "awaiting_approval"
  const plan = () => props.workflow.plan
  const parts = createMemo(() => workflowParts(props.workflow))

  const handleApprove = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await props.onApprove(props.workflow.id)
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to approve workflow"))
      )
    } finally {
      setActing(false)
    }
  }

  const handleCancel = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await props.onCancel(props.workflow.id)
    } finally {
      setActing(false)
    }
  }

  return (
    <div class="flex flex-col gap-4 p-4">
      {/* Header */}
      <div
        data-testid="workflow-detail-header"
        class="flex flex-wrap items-start gap-3"
      >
        <button
          type="button"
          onClick={props.onBack}
          aria-label={t(msg("Back to tasks"))}
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft class="h-4 w-4" />
        </button>
        <div class="flex min-h-11 min-w-0 flex-[1_1_180px] flex-wrap items-center gap-2">
          <Layers class="h-4 w-4 shrink-0 text-foreground" />
          <WorkflowStatusBadge status={props.workflow.status} />
          <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
            <T>Workflow</T>
          </span>
        </div>
        <Show when={props.canMutate && (isRunning() || isAwaitingApproval())}>
          <div class="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 max-sm:ml-0 max-sm:w-full max-sm:justify-start">
            {/* Durable, refresh-proof approve for a workflow stuck awaiting
              approval — server-backed so it survives a lost chat card. */}
            <Show when={props.canMutate && isAwaitingApproval()}>
              <button
                type="button"
                onClick={handleApprove}
                disabled={acting()}
                class="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg border border-green-400/30 bg-green-400/10 px-3 text-sm! font-medium text-green-400 transition-colors hover:bg-green-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <Check class="h-3.5 w-3.5" />
                <T>Approve &amp; run</T>
              </button>
            </Show>
            <Show
              when={props.canMutate && (isRunning() || isAwaitingApproval())}
            >
              <button
                type="button"
                onClick={handleCancel}
                disabled={acting()}
                class="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 text-sm! font-medium text-amber-400 transition-colors hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <StopCircle class="h-3.5 w-3.5" />
                <T>Cancel</T>
              </button>
            </Show>
          </div>
        </Show>
      </div>

      {/* Goal */}
      <CollapsibleSection title={t(msg("Goal"))} defaultExpanded>
        <CollapsibleText text={props.workflow.goal} />
      </CollapsibleSection>

      {/* Plan rationale */}
      <Show when={plan()?.rationale}>
        <CollapsibleSection
          title={t(msg("Why this plan"))}
          defaultExpanded={false}
        >
          <CollapsibleText text={plan()?.rationale ?? ""} />
        </CollapsibleSection>
      </Show>

      {/* Sub-agents */}
      <Show when={parts().length > 0}>
        <CollapsibleSection
          title={t(msg("Parts ({{count}})"), {
            count: parts().length,
          })}
          defaultExpanded
        >
          <div class="flex flex-col gap-2">
            <For each={parts()} keyed={false}>
              {(part) => {
                const open = () => {
                  const id = part().jobId
                  if (id) props.onSelectJob?.(id)
                }
                return (
                  <div
                    class="rounded-lg border border-border/60 bg-muted/20 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    data-part-job-id={part().jobId}
                    role={part().jobId ? "button" : undefined}
                    tabindex={part().jobId ? 0 : undefined}
                    onClick={open}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return
                      if (!part().jobId) return
                      e.preventDefault()
                      open()
                    }}
                    style={{ cursor: part().jobId ? "pointer" : "default" }}
                  >
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex min-w-0 flex-wrap items-center gap-2">
                        <span class="min-w-0 break-words rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          {part().task.label}
                        </span>
                        <Show when={part().status}>
                          {(status) => <StatusBadge status={status()} />}
                        </Show>
                      </div>
                      <PartCost part={part()} />
                    </div>
                    <p class="mt-1.5 text-[12px] leading-snug text-foreground/80">
                      {part().task.prompt}
                    </p>
                    <Show when={part().jobId}>
                      <p class="mt-1.5 text-[10px] font-mono text-muted-foreground">
                        <T>
                          job <Var>{part().jobId?.slice(0, 8)}</Var> — click to
                          open
                        </T>
                      </p>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </CollapsibleSection>
      </Show>

      {/* Synthesis output */}
      <Show when={props.workflow.synthesisOutput}>
        <CollapsibleSection title={t(msg("Result"))} defaultExpanded>
          <CollapsibleText text={props.workflow.synthesisOutput ?? ""} />
        </CollapsibleSection>
      </Show>

      {/* Error */}
      <Show when={props.workflow.errorMessage}>
        <div class="rounded-xl border border-[var(--app-danger,var(--status-danger))]/30 bg-[var(--app-danger,var(--status-danger))]/5 p-4">
          <div class="flex items-center gap-2 text-[13px] font-medium text-[var(--app-danger,var(--status-danger))]">
            <AlertTriangle class="h-4 w-4" />
            <T>Error</T>
          </div>
          <p class="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
            {props.workflow.errorMessage}
          </p>
        </div>
      </Show>

      {/* Usage */}
      <CollapsibleSection
        title={t(msg("Usage"))}
        defaultExpanded={props.workflow.actualMillicents > 0}
      >
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard
            icon={<Coins class="h-3.5 w-3.5" />}
            label={t(msg("Estimated cost"))}
            value={formatCost(props.workflow.estimatedMillicents)}
          />
          <StatCard
            icon={<Coins class="h-3.5 w-3.5" />}
            label={t(msg("Spent"))}
            value={formatCost(props.workflow.actualMillicents)}
          />
          <StatCard
            icon={<Cpu class="h-3.5 w-3.5" />}
            label={t(msg("Input tokens"))}
            value={props.workflow.actualInputTokens.toLocaleString()}
          />
          <StatCard
            label={t(msg("Output tokens"))}
            value={props.workflow.actualOutputTokens.toLocaleString()}
          />
          <StatCard
            icon={<Layers class="h-3.5 w-3.5" />}
            label={t(msg("Parts"))}
            value={String(props.workflow.jobIds.length)}
          />
          <Show when={props.workflow.approvedAt}>
            <StatCard
              icon={<Clock class="h-3.5 w-3.5" />}
              label={t(msg("Approved"))}
              value={new Date(
                props.workflow.approvedAt ?? ""
              ).toLocaleTimeString()}
            />
          </Show>
        </div>
      </CollapsibleSection>
    </div>
  )
}
