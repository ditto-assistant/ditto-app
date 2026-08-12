/**
 * Card providers built from real app state.
 *
 * The settings card proved the pattern: Ditto can build a genuinely useful
 * generated card from data it already holds, with no model in the loop at all.
 * That is how gen UI gets past "settings only" without waiting for a backend —
 * the model is not the only thing that can decide a card is worth showing.
 *
 * A provider takes REAL data (agent jobs here) and returns a semantic card in
 * the same shape backend#2125 emits, so it flows through the exact same
 * bridge, renderer, rubric and security boundary as a model-authored one.
 * Nothing here is a fixture; if there are no jobs, there is no card.
 */

import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"

export interface TaskView {
  id: string
  title: string
  status:
    | "awaiting_approval"
    | "pending"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
  /** Relative age, e.g. "2m ago" — already formatted by the caller. */
  age: string
  /** Real usage reported by the run. Absent for jobs that never started. */
  usage?: {
    modelCalls: number
    totalTokens: number
    runtimeSeconds: number
    costMillicents: number
  }
}

/** Job status → the semantic item status the bridge understands. */
const ITEM_STATUS = {
  awaiting_approval: "pending",
  pending: "pending",
  running: "working",
  completed: "complete",
  failed: "failed",
  cancelled: "ready",
} as const

const base = (over: Partial<GenUICardValue>): GenUICardValue =>
  ({
    kind: "gen_ui",
    version: "1",
    uiId: "",
    placement: "inline",
    presentation: "status",
    state: "complete",
    eyebrow: "",
    title: "",
    summary: "",
    sections: [],
    actions: [],
    ...over,
  }) as GenUICardValue

/**
 * "What's running?" — a status card over the user's real jobs.
 *
 * Returns null when there is nothing to report, because a card that says
 * "0 tasks" is worse than no card: it costs a turn and answers nothing.
 */
export function tasksCard(tasks: TaskView[]): GenUICardValue | null {
  if (tasks.length === 0) return null

  const live = tasks.filter(
    (t) => t.status === "running" || t.status === "pending"
  )
  const failed = tasks.filter((t) => t.status === "failed")
  // Capped at the wire format's own per-section limit; the surface holds
  // the rest.
  const rows = tasks.slice(0, 8).map((task) => ({
    id: task.id,
    label: task.title,
    value: "",
    description: task.age,
    status: ITEM_STATUS[task.status],
  }))

  return base({
    uiId: `tasks-${tasks.length}`,
    presentation: "status",
    state:
      live.length > 0 ? "working" : failed.length > 0 ? "failed" : "complete",
    eyebrow: "Tasks",
    title:
      live.length > 0
        ? `${live.length} ${live.length === 1 ? "task is" : "tasks are"} running`
        : "No tasks running",
    summary:
      failed.length > 0
        ? `${failed.length} failed and ${failed.length === 1 ? "needs" : "need"} a look.`
        : "Everything Ditto is working on right now.",
    // A `progress` section already renders its own rows, so adding a
    // checklist beside it listed every task twice. One section, chosen by
    // whether a ratio is meaningful: a bar over a single task is just a
    // decorated status chip.
    sections: [
      tasks.length > 1
        ? {
            type: "progress" as const,
            title: "Overall",
            body: "",
            items: rows,
          }
        : {
            type: "checklist" as const,
            title: "Recent",
            body: "",
            items: rows,
          },
    ],
    // Stopping is offered only when exactly one run is live, for the same
    // reason approve is: a single "Stop" button with several running would not
    // say what it stops. It is destructive, so the card confirms before it
    // throws that work away.
    actions:
      live.length === 1
        ? [
            {
              id: "open",
              label: "Open tasks",
              kind: "invoke",
              action: "openTasks",
              args: {},
              style: "secondary",
            },
            {
              id: "stop",
              label: "Stop it",
              kind: "invoke",
              action: "cancelTask",
              args: { jobId: live[0].id },
              style: "destructive",
            },
          ]
        : [
            {
              id: "open",
              label: "Open tasks",
              kind: "invoke",
              action: "openTasks",
              args: {},
              style: "secondary",
            },
          ],
  })
}

/**
 * "What needs me?" — only work that is genuinely blocked on the user.
 *
 * This is the suggestion surface, and it is deliberately not a recommender:
 * every row is something the user has already started that cannot proceed
 * without them. Inventing suggestions is how assistants become noise.
 */
export function attentionCard(tasks: TaskView[]): GenUICardValue | null {
  const waiting = tasks.filter((t) => t.status === "awaiting_approval")
  const failed = tasks.filter((t) => t.status === "failed")
  if (waiting.length === 0 && failed.length === 0) return null

  const first = waiting[0]

  return base({
    uiId: `attention-${waiting.length}-${failed.length}`,
    // This card is asking, not reporting, so it earns the emphasis.
    placement: "attention",
    presentation: "review",
    state: waiting.length > 0 ? "attention" : "failed",
    eyebrow: "Needs you",
    title:
      waiting.length > 0
        ? `${waiting.length} ${waiting.length === 1 ? "task needs" : "tasks need"} approval`
        : `${failed.length} ${failed.length === 1 ? "task" : "tasks"} failed`,
    summary:
      waiting.length > 0
        ? "Nothing runs until you approve it."
        : "These stopped before finishing.",
    sections: [
      {
        type: "checklist",
        title: waiting.length > 0 ? "Waiting on you" : "Failed",
        body: "",
        items: [...waiting, ...failed].slice(0, 8).map((task) => ({
          id: task.id,
          label: task.title,
          value: "",
          description: task.age,
          status: ITEM_STATUS[task.status],
        })),
      },
    ],
    // Approve is offered only when there is exactly one thing to approve —
    // a single button that silently approves an unspecified job would be a
    // lie about what it does.
    actions:
      waiting.length === 1 && first
        ? [
            {
              id: "approve",
              label: "Approve & run",
              kind: "invoke",
              action: "approveTask",
              args: { jobId: first.id },
              style: "primary",
            },
            {
              id: "open",
              label: "Review it",
              kind: "invoke",
              action: "openTask",
              args: { jobId: first.id },
              style: "secondary",
            },
          ]
        : [
            {
              id: "open",
              label: "Open tasks",
              kind: "invoke",
              action: "openTasks",
              args: {},
              style: "secondary",
            },
          ],
  })
}

/** Whole credits from millicents, e.g. 250 → "$0.003". */
const money = (millicents: number) => `$${(millicents / 100_000).toFixed(3)}`

/** "1m 04s" / "2h 03m" — compact enough for a table cell. */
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

/**
 * "What has this cost me?" — a receipt over real reported usage.
 *
 * Renders as a facts table because these are label/value pairs a user compares
 * rather than acts on. Null unless something actually reported usage: a table
 * of zeroes is not an answer.
 */
export function usageCard(tasks: TaskView[]): GenUICardValue | null {
  const withUsage = tasks.filter((t) => t.usage)
  if (withUsage.length === 0) return null

  const total = withUsage.reduce(
    (acc, t) => ({
      modelCalls: acc.modelCalls + (t.usage?.modelCalls ?? 0),
      totalTokens: acc.totalTokens + (t.usage?.totalTokens ?? 0),
      runtimeSeconds: acc.runtimeSeconds + (t.usage?.runtimeSeconds ?? 0),
      costMillicents: acc.costMillicents + (t.usage?.costMillicents ?? 0),
    }),
    { modelCalls: 0, totalTokens: 0, runtimeSeconds: 0, costMillicents: 0 }
  )
  if (total.modelCalls === 0 && total.totalTokens === 0) return null

  const fact = (id: string, label: string, value: string) => ({
    id,
    label,
    value,
    description: "",
    status: "ready" as const,
  })

  return base({
    uiId: `usage-${withUsage.length}`,
    // A record of work already done, so it recedes rather than asking.
    presentation: "receipt",
    state: "complete",
    eyebrow: "Usage",
    title: `${withUsage.length} ${withUsage.length === 1 ? "task" : "tasks"} reported usage`,
    summary: `${money(total.costMillicents)} across ${total.modelCalls} model ${total.modelCalls === 1 ? "call" : "calls"}.`,
    sections: [
      {
        type: "facts",
        title: "Totals",
        body: "",
        items: [
          fact("calls", "Model calls", total.modelCalls.toLocaleString()),
          fact("tokens", "Total tokens", total.totalTokens.toLocaleString()),
          fact("runtime", "Runtime", runtime(total.runtimeSeconds)),
          fact("cost", "Est. cost", money(total.costMillicents)),
        ],
      },
    ],
    actions: [
      {
        id: "open",
        label: "Open tasks",
        kind: "invoke",
        action: "openTasks",
        args: {},
        style: "secondary",
      },
    ],
  })
}
