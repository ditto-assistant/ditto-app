/**
 * Bridge: an agent job (Ditto Code task) → the Ditto A2UI catalog.
 *
 * WHY THIS EXISTS
 *
 * Agent Tasks is a REAL product surface, not model output — so unlike
 * `genUIBridge` there is no agent anywhere in this path. Ditto owns the data
 * and Ditto owns the topology; this module is purely "how a job is drawn".
 *
 * Rendering it through A2UI buys three things:
 *
 *   1. One rendering language. The task detail was ~640 lines of bespoke JSX
 *      with its own status vocabulary (green/sky/amber/red/blue Tailwind
 *      classes). The catalog's `StatusChip` pairs a glyph with a label, so
 *      state never depends on colour alone — the rule the rest of generated UI
 *      already follows.
 *   2. Files produced become real `FileRefCard`s resolved through the same
 *      file host as generated cards, so a task's artifacts are openable rather
 *      than a count.
 *   3. The catalog gets exercised by production data, which is the only honest
 *      test of whether it is product-grade.
 *
 * Actions are `event`s carrying the id the host already handles (approve /
 * pause / resume / stop / delete / openTask / openFiles), so the existing
 * mutation handlers stay exactly where they are — this module never mutates.
 */

import type { A2UIComponent } from "../runtime/types"

export type AgentJobBridgeStatus =
  | "awaiting_approval"
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"

/** The subset of an `AgentJob` this bridge draws. */
export interface AgentJobView {
  id: string
  status: AgentJobBridgeStatus
  /** Human title; falls back to the prompt. */
  title: string
  prompt: string
  pipelineLabel: string
  awaitingApproval: boolean
  paused: boolean
  attempt: number
  maxAttempts: number
  errorMessage?: string | null
  errorCode?: string | null
  modelCalls: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostMillicents: number
  runtimeSeconds: number
}

export interface AgentJobArtifactView {
  fileId: string
  label: string
  caption?: string
}

export interface AgentJobEventView {
  id: string
  label: string
  detail?: string
  status: "pending" | "working" | "complete" | "failed"
}

export interface AgentJobCapabilities {
  canMutate: boolean
  /** Ditto Code exposes pause/stop; docx jobs do not. */
  canControlRun: boolean
}

export interface AgentJobBridgeInput {
  job: AgentJobView
  /**
   * Omit to leave "Files produced" out of the tree.
   *
   * `AgentJobArtifacts` is ~610 lines carrying the per-run manifest, including
   * files that were NOT saved and why ("Too large to save", "Unsupported
   * binary"). A list of FileRefCards cannot express that, so the host keeps
   * rendering it natively rather than trading information for uniformity.
   */
  artifacts?: AgentJobArtifactView[]
  /**
   * Omit to leave activity out of the tree entirely.
   *
   * `AgentEventLog` is ~870 lines of event-type-specific rendering (startup
   * steppers, Q&A pairing, tool output). Flattening that into a generic List
   * would lose real information, so the host keeps rendering it natively and
   * simply does not pass events here. An empty ARRAY still means "no events
   * yet" and renders the empty state.
   */
  events?: AgentJobEventView[]
  capabilities: AgentJobCapabilities
  /**
   * Which half of the job to draw.
   *
   * The host renders rich native panels (per-run artifact manifest, event log)
   * BETWEEN the job's identity and its controls. Emitting one tree would put
   * the action row in the middle of the screen, above those panels — so the
   * tree is split and rendered as two surfaces with the native panels between.
   *
   *   "head" — status, task, error
   *   "foot" — usage + the action row
   *   "all"  — everything (default; used by tests and any host with no native
   *            panels to interleave)
   */
  part?: "all" | "head" | "foot"
}

/** Job status → the catalog's StatusValue vocabulary. */
const STATUS: Record<AgentJobBridgeStatus, string> = {
  awaiting_approval: "needs-approval",
  pending: "waiting",
  running: "working",
  completed: "done",
  failed: "failed",
  cancelled: "idle",
}

const EVENT_STATUS = {
  pending: "waiting",
  working: "working",
  complete: "done",
  failed: "failed",
} as const

export interface BridgeResult {
  components: A2UIComponent[]
  data: Record<string, unknown>
}

/**
 * Expand a job into catalog components plus the data model they bind against.
 * Pure and deterministic — same job in, same tree out.
 */
export function agentJobToA2UI(input: AgentJobBridgeInput): BridgeResult {
  const { job, artifacts, events, capabilities } = input
  const part = input.part ?? "all"
  const wantsHead = part === "all" || part === "head"
  const wantsFoot = part === "all" || part === "foot"
  const hasFiles = artifacts !== undefined && wantsHead
  const components: A2UIComponent[] = []
  const rootChildren: string[] = []
  const data: Record<string, unknown> = {}

  const push = (component: A2UIComponent) => {
    components.push(component)
    return component.id
  }

  /* --- Status header ---------------------------------------------------- */
  if (wantsHead) {
    const headerChildren = ["jobStatus", "jobPipeline"]
    push({
      id: "jobStatus",
      component: "StatusChip",
      // Glyph + label, never colour alone.
      label: job.awaitingApproval
        ? "needs approval"
        : job.paused
          ? "paused"
          : job.status,
      status: job.awaitingApproval
        ? "needs-approval"
        : job.paused
          ? "waiting"
          : STATUS[job.status],
    })
    push({
      id: "jobPipeline",
      component: "Badge",
      label: job.pipelineLabel,
    })
    if (job.attempt > 1) {
      // A silent auto-retry would misrepresent what happened.
      headerChildren.push("jobAttempt")
      push({
        id: "jobAttempt",
        component: "Badge",
        label: `Attempt ${job.attempt} of ${job.maxAttempts}`,
      })
    }
    rootChildren.push(
      push({
        id: "jobHeader",
        component: "Row",
        gap: "sm",
        children: headerChildren,
      })
    )

    /* --- The task itself --------------------------------------------------- */
    rootChildren.push(
      push({
        id: "jobTask",
        component: "ListRow",
        title: job.title || job.prompt,
        ...(job.status === "running"
          ? { subtitle: "Working on this now" }
          : {}),
        leading: "jobTaskIcon",
        action: { event: { name: "openTask", context: { jobId: job.id } } },
      })
    )
    push({ id: "jobTaskIcon", component: "Icon", name: "doc", size: "sm" })
  }

  /* --- Error ------------------------------------------------------------- */
  if (wantsHead && job.errorMessage) {
    rootChildren.push(
      push({
        id: "jobError",
        component: "Callout",
        tone: "destructive",
        title: job.errorCode ? `Error · ${job.errorCode}` : "Error",
        body: job.errorMessage,
      })
    )
  }

  /* --- Files produced ---------------------------------------------------- */
  // Real, openable references rather than a count. Resolution goes through the
  // same file host as generated cards, so an artifact the viewer cannot access
  // fails closed instead of rendering a dead row.
  const fileIds = (artifacts ?? []).map((artifact, i) => {
    const id = `jobFile-${i}`
    push({
      id,
      component: "FileRefCard",
      fileId: artifact.fileId,
      label: artifact.label,
      caption: artifact.caption,
    })
    return id
  })
  if (hasFiles) {
    push({
      id: "jobFilesBody",
      component: "Column",
      gap: "xs",
      children: fileIds.length > 0 ? fileIds : ["jobFilesEmpty"],
    })
    if (fileIds.length === 0) {
      push({
        id: "jobFilesEmpty",
        component: "EmptyState",
        title: "No files yet",
        body: "Files this task produces will appear here.",
      })
    }
  }

  /* --- Agent activity ---------------------------------------------------- */
  const hasActivity = events !== undefined && wantsHead
  data.events = (events ?? []).map((event) => ({
    label: event.label,
    detail: event.detail ?? "",
    status: EVENT_STATUS[event.status],
  }))
  if (hasActivity) {
    push({
      id: "jobActivityList",
      component: "List",
      items: { path: "/events" },
      template: "jobActivityRow",
      emptyState: "jobActivityEmpty",
    })
    push({
      id: "jobActivityRow",
      component: "ListRow",
      title: "${label}",
      subtitle: "${detail}",
      trailing: "jobActivityChip",
    })
    push({
      id: "jobActivityChip",
      component: "StatusChip",
      label: "${status}",
      // Bound so each row's glyph matches its own state.
      status: { path: "status" },
    })
    push({
      id: "jobActivityEmpty",
      component: "EmptyState",
      title: "No events yet",
      body: "Activity appears here as the agent works.",
    })
  }

  /* --- Usage ------------------------------------------------------------- */
  const hasUsage =
    wantsFoot &&
    (job.modelCalls > 0 || job.totalTokens > 0 || job.runtimeSeconds > 0)
  if (hasUsage) {
    data.usage = [
      { label: "Model calls", value: job.modelCalls.toLocaleString() },
      { label: "Input tokens", value: job.inputTokens.toLocaleString() },
      { label: "Output tokens", value: job.outputTokens.toLocaleString() },
      { label: "Total tokens", value: job.totalTokens.toLocaleString() },
      {
        label: "Est. cost",
        value: `$${(job.estimatedCostMillicents / 100_000).toFixed(3)}`,
      },
      { label: "Runtime", value: formatRuntime(job.runtimeSeconds) },
    ]
    push({
      id: "jobUsageTable",
      component: "Table",
      caption: "Usage",
      columns: [
        { key: "label", label: "Metric" },
        { key: "value", label: "Value" },
      ],
      rows: { path: "/usage" },
      emptyState: "jobUsageEmpty",
    })
    push({
      id: "jobUsageEmpty",
      component: "EmptyState",
      title: "No usage recorded",
      body: "This task reported no model calls or runtime.",
    })
  }

  // One Accordion carries the three detail sections. `Section` in this catalog
  // is a titled block with no collapse affordance, and these are exactly the
  // things a reader scans past — so they collapse, with only the section that
  // has content opening by default.
  const panels: Record<string, unknown>[] = []
  if (hasFiles) {
    panels.push({
      id: "files",
      label: `Files produced (${(artifacts ?? []).length})`,
      child: "jobFilesBody",
      open: (artifacts ?? []).length > 0,
    })
  }
  if (hasActivity) {
    panels.push({
      id: "activity",
      label: "Agent activity",
      child: "jobActivityList",
      open: (events ?? []).length > 0,
    })
  }
  if (hasUsage) {
    // Collapsed by default, matching the surface it replaces.
    panels.push({ id: "usage", label: "Usage", child: "jobUsageTable" })
  }
  // The catalog requires at least one panel, so an Accordion is only emitted
  // when something actually collapses into it.
  if (panels.length > 0) {
    rootChildren.push(
      push({ id: "jobPanels", component: "Accordion", items: panels })
    )
  }

  /* --- Actions ----------------------------------------------------------- */
  // Every action is an EVENT the host already knows how to run; this module
  // never mutates anything itself.
  const actionIds: string[] = []
  const action = (
    id: string,
    label: string,
    name: string,
    variant: string,
    tone?: string
  ) => {
    actionIds.push(id)
    push({
      id,
      component: "Button",
      label,
      variant,
      ...(tone ? { tone } : {}),
      action: { event: { name, context: { jobId: job.id } } },
    })
  }

  if (wantsFoot && capabilities.canMutate) {
    if (job.awaitingApproval) {
      action("jobApprove", "Approve & run", "approve", "primary")
    }
    if (capabilities.canControlRun && isLive(job)) {
      action(
        "jobPause",
        job.paused ? "Resume" : "Pause",
        job.paused ? "resume" : "pause",
        "secondary"
      )
    }
    if (isLive(job) || job.awaitingApproval) {
      action(
        "jobStop",
        job.awaitingApproval ? "Cancel" : "Stop",
        "stop",
        "secondary"
      )
    }
    if (job.status === "completed") {
      action("jobFiles", "View project in Files", "openFiles", "secondary")
    }
    // Destructive last, and marked by tone rather than a bespoke red button.
    action("jobDelete", "Delete", "delete", "secondary", "destructive")
  }

  if (actionIds.length > 0) {
    rootChildren.push(
      push({
        id: "jobActions",
        component: "Row",
        gap: "sm",
        justify: "end",
        children: actionIds,
      })
    )
  }

  components.unshift({
    id: "root",
    component: "Column",
    gap: "md",
    children: rootChildren,
  })

  return { components, data }
}

function isLive(job: AgentJobView): boolean {
  return job.status === "running" || job.status === "pending"
}

/** "1m 04s" / "2h 03m" — compact enough for a table cell. */
export function formatRuntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—"
  const total = Math.floor(seconds)
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`
  return `${s}s`
}
