import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Clock,
  Coins,
  Cpu,
  ExternalLink,
  GitBranch,
  StopCircle,
  Trash2,
} from "lucide-solid"
import { createSignal, Show } from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import { useAgentJobEvents } from "@/hooks/useAgentJobs"
import { rightSidebarOpen, setRightPaneTab } from "@/hooks/useArtifactViewer"
import { requestFiles } from "@/hooks/useHomeScreen"
import { StatusBadge } from "./StatusBadge"
import { CollapsibleSection, CollapsibleText } from "./CollapsibleSection"
import { AgentEventLog } from "./AgentEventLog"

interface AgentJobDetailProps {
  job: AgentJob
  onBack: () => void
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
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

function backendLabel(job: AgentJob): string {
  return job.executionBackend === "cursor" ? "Cursor Cloud" : "Ditto Code"
}

export function AgentJobDetail(props: AgentJobDetailProps) {
  const [acting, setActing] = createSignal(false)
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isCursorJob = () => props.job.executionBackend === "cursor"

  const eventsQuery = useAgentJobEvents(() => props.job.id, isRunning)

  const handleCancel = async () => {
    if (acting()) return
    setActing(true)
    try {
      await props.onCancel(props.job.id)
    } finally {
      setActing(false)
    }
  }

  const handleDelete = async () => {
    if (acting()) return
    setActing(true)
    try {
      await props.onDelete(props.job.id)
      props.onBack()
    } finally {
      setActing(false)
    }
  }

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
            {backendLabel(props.job)}
          </span>
        </div>
        <div class="flex items-center gap-1.5">
          <Show when={isRunning()}>
            <button
              type="button"
              onClick={handleCancel}
              disabled={acting()}
              class="flex h-8 items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 text-[11px] font-medium text-amber-400 transition-colors hover:bg-amber-400/20 disabled:opacity-50"
            >
              <StopCircle class="h-3.5 w-3.5" />
              Stop
            </button>
          </Show>
          <button
            type="button"
            onClick={handleDelete}
            disabled={acting()}
            class="flex h-8 items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 text-[11px] font-medium text-red-400 transition-colors hover:bg-red-400/20 disabled:opacity-50"
          >
            <Trash2 class="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>

      {/* View in Files */}
      <Show when={props.job.status === "completed" && !isCursorJob()}>
        <button
          type="button"
          onClick={() => {
            // Open files view first, then set filter after it mounts
            const filesInCenter = document.querySelector(
              '[data-main-surface="files"]'
            )
            if (filesInCenter) {
              // Files already in center — switch its tab to files
              window.dispatchEvent(
                new CustomEvent("ditto:set-files-tab", {
                  detail: { tab: "files" },
                })
              )
            } else if (rightSidebarOpen()) {
              setRightPaneTab("files")
            } else {
              requestFiles()
            }
            // Delay filter event so the Files view has time to mount
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("ditto:set-artifact-filter", {
                  detail: { filter: "projects" },
                })
              )
            }, 100)
          }}
          class="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-[13px] font-medium text-primary transition-colors hover:bg-primary/20"
        >
          <Briefcase class="h-4 w-4" />
          View project in Files
        </button>
      </Show>

      {/* Cursor Result */}
      <Show
        when={
          isCursorJob() &&
          (props.job.cursorStatus ||
            props.job.cursorBranch ||
            props.job.cursorPrUrl)
        }
      >
        <div class="rounded-xl border border-border bg-muted/20 p-4">
          <div class="flex items-center gap-2 text-[13px] font-medium text-foreground">
            <GitBranch class="h-4 w-4 text-primary" />
            Cursor Cloud
          </div>
          <div class="mt-3 grid gap-2 text-xs text-muted-foreground">
            <Show when={props.job.cursorStatus}>
              <div class="flex items-center justify-between gap-3">
                <span>Status</span>
                <span class="font-medium text-foreground">
                  {props.job.cursorStatus}
                </span>
              </div>
            </Show>
            <Show when={props.job.cursorBranch}>
              <div class="flex items-center justify-between gap-3">
                <span>Branch</span>
                <code class="rounded bg-background px-1.5 py-0.5 text-[11px] text-foreground">
                  {props.job.cursorBranch}
                </code>
              </div>
            </Show>
          </div>
          <Show when={props.job.cursorPrUrl}>
            <a
              href={props.job.cursorPrUrl!}
              target="_blank"
              rel="noopener noreferrer"
              class="mt-3 inline-flex h-9 items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 text-[12px] font-medium text-primary transition-colors hover:bg-primary/20"
            >
              <ExternalLink class="h-3.5 w-3.5" />
              Open pull request
            </a>
          </Show>
        </div>
      </Show>

      {/* Task (prompt) */}
      <CollapsibleSection title="Task" defaultExpanded>
        <CollapsibleText text={props.job.prompt} />
      </CollapsibleSection>

      {/* Event Log */}
      <AgentEventLog
        events={eventsQuery.data?.events ?? []}
        isRunning={isRunning()}
      />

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
