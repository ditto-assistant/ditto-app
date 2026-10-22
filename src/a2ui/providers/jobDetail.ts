/**
 * One agent job, as a card.
 *
 * This replaces the Agent Tasks detail SCREEN. Everything that screen could
 * show has to survive the move or the deletion is a regression, so this
 * carries the two things a generic card would have dropped:
 *
 *   - the per-run FILE MANIFEST, including files that were NOT saved and why
 *     ("Too large to save", "Unsupported binary"). A list of saved artifacts
 *     alone would quietly under-report what a run produced.
 *   - the EVENT LOG, so the run is still accountable step by step.
 *
 * Steering is not rebuilt because it does not need to be: the screen had its
 * own message box, and a card lives in a conversation that already has one.
 */

import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"

export type JobDetailStatus =
  | "awaiting_approval"
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"

export interface JobFile {
  /** Artifact id when the file was saved; absent when it was not. */
  fileId?: string
  path: string
  /** Why it was not saved. Empty for saved files. */
  reason?: string
  saved: boolean
}

export interface JobEvent {
  id: string
  label: string
  detail?: string
  status: "pending" | "working" | "complete" | "failed"
}

export interface JobDetailView {
  id: string
  title: string
  status: JobDetailStatus
  pipelineLabel: string
  paused: boolean
  attempt: number
  maxAttempts: number
  errorMessage?: string | null
  /** Already mapped to friendly text by the caller. */
  errorCode?: string | null
  files: JobFile[]
  events: JobEvent[]
  usage?: {
    modelCalls: number
    totalTokens: number
    runtimeSeconds: number
    costMillicents: number
  }
}

const CARD_STATE = {
  awaiting_approval: "attention",
  pending: "working",
  running: "working",
  completed: "complete",
  failed: "failed",
  cancelled: "complete",
} as const

/** "1m 04s" / "2h 03m". */
function runtime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—"
  const total = Math.floor(seconds)
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`
  return `${s}s`
}

const money = (millicents: number) => `$${(millicents / 100_000).toFixed(3)}`

/**
 * Build the card for one job. Sections are included only when they have
 * something to say, so a freshly-created run is a short card rather than four
 * empty boxes — and the wire format caps a card at five sections.
 */
export function jobDetailCard(job: JobDetailView): GenUICardValue {
  const isLive = job.status === "running" || job.status === "pending"
  const awaiting = job.status === "awaiting_approval"

  const sections: GenUICardValue["sections"] = []

  if (job.errorMessage) {
    sections.push({
      type: "text",
      title: job.errorCode ? `Error · ${job.errorCode}` : "Error",
      body: job.errorMessage,
      items: [],
    })
  }

  if (job.files.length > 0) {
    // Saved and unsaved together, because "3 files produced" is a lie if two
    // of them were dropped for being too big.
    sections.push({
      type: "checklist",
      title: `Files produced (${job.files.filter((f) => f.saved).length}/${job.files.length})`,
      body: "",
      items: job.files.slice(0, 8).map((file, i) => ({
        id: `f-${i}`,
        label: file.path,
        value: "",
        description: file.saved ? "Saved" : file.reason || "Not saved",
        status: file.saved ? ("complete" as const) : ("failed" as const),
        ...(file.saved && file.fileId ? { fileId: file.fileId } : {}),
      })),
    })
  }

  if (job.events.length > 0) {
    sections.push({
      type: "progress",
      title: "Activity",
      body: "",
      items: job.events.slice(0, 8).map((event) => ({
        id: event.id,
        label: event.label,
        value: "",
        description: event.detail ?? "",
        // Already the wire's semantic vocabulary; the bridge maps it to a
        // glyph. Re-mapping here produced StatusValues the schema rejects.
        status: event.status,
      })),
    })
  }

  if (job.usage && (job.usage.modelCalls > 0 || job.usage.totalTokens > 0)) {
    const u = job.usage
    sections.push({
      type: "facts",
      title: "Usage",
      body: "",
      items: [
        ["Model calls", u.modelCalls.toLocaleString()],
        ["Total tokens", u.totalTokens.toLocaleString()],
        ["Runtime", runtime(u.runtimeSeconds)],
        ["Est. cost", money(u.costMillicents)],
      ].map(([label, value], i) => ({
        id: `u-${i}`,
        label,
        value,
        description: "",
        status: "ready" as const,
      })),
    })
  }

  // A card must have at least one section; a job with nothing yet still has a
  // state worth stating.
  if (sections.length === 0) {
    sections.push({
      type: "text",
      title: "",
      body: isLive
        ? "This run has not reported anything yet."
        : "This run produced no files or events.",
      items: [],
    })
  }

  const actions: GenUICardValue["actions"] = []
  if (awaiting) {
    actions.push({
      id: "approve",
      label: "Approve & run",
      kind: "invoke",
      action: "approveTask",
      args: { jobId: job.id },
      style: "primary",
    })
  }
  if (isLive || awaiting) {
    // Destructive, so the card confirms before throwing the work away.
    actions.push({
      id: "stop",
      label: awaiting ? "Cancel it" : "Stop it",
      kind: "invoke",
      action: "cancelTask",
      args: { jobId: job.id },
      style: "destructive",
    })
  }

  return {
    kind: "gen_ui",
    version: "1",
    uiId: `job-${job.id}`,
    // A run waiting on approval is asking; anything else is reporting.
    placement: awaiting ? "attention" : "inline",
    presentation: awaiting ? "review" : isLive ? "status" : "receipt",
    state: job.paused ? "working" : CARD_STATE[job.status],
    eyebrow: job.pipelineLabel,
    title: job.title,
    summary:
      job.attempt > 1
        ? `Attempt ${job.attempt} of ${job.maxAttempts}.`
        : job.paused
          ? "Paused."
          : "",
    sections: sections.slice(0, 5),
    actions: actions.slice(0, 3),
  } as GenUICardValue
}
