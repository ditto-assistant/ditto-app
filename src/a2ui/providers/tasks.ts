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
    sections: [
      {
        type: "checklist",
        title: "Recent",
        body: "",
        // Capped at the wire format's own limit; the surface holds the rest.
        items: tasks.slice(0, 8).map((task) => ({
          id: task.id,
          label: task.title,
          value: "",
          description: task.age,
          status: ITEM_STATUS[task.status],
        })),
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
