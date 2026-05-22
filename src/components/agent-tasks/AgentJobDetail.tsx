import { AlertTriangle, ArrowLeft, Clock, Coins, Cpu } from "lucide-solid"
import { Show } from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import { StatusBadge } from "./StatusBadge"
import { CollapsibleSection, CollapsibleText } from "./CollapsibleSection"

interface AgentJobDetailProps {
  job: AgentJob
  onBack: () => void
}

function formatRuntime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

function formatCost(millicents: number): string {
  if (millicents === 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

export function AgentJobDetail(props: AgentJobDetailProps) {
  return (
    <div class="flex flex-col gap-4 p-4">
      {/* Header */}
      <div class="flex items-center gap-3">
        <button
          type="button"
          onClick={props.onBack}
          class="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft class="h-4 w-4" />
        </button>
        <div class="flex flex-1 items-center gap-2">
          <StatusBadge status={props.job.status} />
          <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {props.job.model}
          </span>
        </div>
        <Show when={props.job.runtimeSeconds > 0}>
          <span class="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock class="h-3 w-3" />
            {formatRuntime(props.job.runtimeSeconds)}
          </span>
        </Show>
      </div>

      {/* Prompt */}
      <CollapsibleSection title="Prompt" defaultExpanded>
        <CollapsibleText text={props.job.prompt} />
      </CollapsibleSection>

      {/* Output */}
      <Show when={props.job.output}>
        <CollapsibleSection title="Output" defaultExpanded>
          <CollapsibleText text={props.job.output!} />
        </CollapsibleSection>
      </Show>

      {/* Error */}
      <Show when={props.job.errorMessage}>
        <div class="rounded-xl border border-red-400/20 bg-red-400/5 p-4">
          <div class="flex items-center gap-2 text-[13px] font-medium text-red-400">
            <AlertTriangle class="h-4 w-4" />
            Error
            <Show when={props.job.errorCode}>
              <span class="rounded bg-red-400/10 px-1.5 py-0.5 text-[10px]">
                {props.job.errorCode}
              </span>
            </Show>
          </div>
          <p class="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-red-300/85">
            {props.job.errorMessage}
          </p>
        </div>
      </Show>

      {/* Usage Stats */}
      <Show
        when={
          props.job.modelCalls > 0 ||
          props.job.totalTokens > 0 ||
          props.job.runtimeSeconds > 0
        }
      >
        <CollapsibleSection title="Usage" defaultExpanded={false}>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard
              icon={<Cpu class="h-3.5 w-3.5" />}
              label="Model Calls"
              value={String(props.job.modelCalls)}
            />
            <StatCard
              label="Input Tokens"
              value={props.job.inputTokens.toLocaleString()}
            />
            <StatCard
              label="Output Tokens"
              value={props.job.outputTokens.toLocaleString()}
            />
            <StatCard
              label="Total Tokens"
              value={props.job.totalTokens.toLocaleString()}
            />
            <StatCard
              icon={<Coins class="h-3.5 w-3.5" />}
              label="Est. Cost"
              value={formatCost(props.job.estimatedCostMillicents)}
            />
            <StatCard
              icon={<Clock class="h-3.5 w-3.5" />}
              label="Runtime"
              value={formatRuntime(props.job.runtimeSeconds)}
            />
          </div>
        </CollapsibleSection>
      </Show>
    </div>
  )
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
