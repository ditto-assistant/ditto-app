/**
 * Turns the user's REAL agent jobs into gen_ui cards.
 *
 * This is what takes gen UI past "settings only" without waiting for a
 * backend: Ditto already holds the data, so it can build the card itself. The
 * result goes through the same bridge, renderer, rubric and action boundary as
 * anything the model authors — the only difference is who decided to show it.
 *
 * Nothing here fabricates. No jobs means no card, which is the correct answer
 * to "what's running?" when nothing is.
 */

import { createMemo, onCleanup } from "solid-js"
import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import {
  attentionCard,
  tasksCard,
  type TaskView,
  usageCard,
} from "@/a2ui/providers/tasks"
import { mentions, registerCardProvider } from "@/a2ui/providers/live"
import { useAgentJobsList } from "@/hooks/useAgentJobs"

/** "2m ago" / "3h ago" / "5d ago" — coarse on purpose. */
function ago(iso: string | undefined): string {
  if (!iso) return ""
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms) || ms < 0) return ""
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export function useTaskCards() {
  const jobs = useAgentJobsList()

  const tasks = createMemo<TaskView[]>(() => {
    // Guarded per the repo's Solid Query rule: reading `.data` while pending
    // suspends, and this sits on a chat-adjacent path.
    if (jobs.isPending || jobs.isLoading) return []
    return (jobs.data?.jobs ?? []).map((job) => ({
      id: job.id,
      title:
        job.title?.trim() ||
        job.prompt.split("\n")[0].trim().slice(0, 60) ||
        "Task",
      status: job.status,
      age: ago(job.createdAt),
      usage:
        job.modelCalls > 0 || job.totalTokens > 0
          ? {
              modelCalls: job.modelCalls,
              totalTokens: job.totalTokens,
              runtimeSeconds: job.runtimeSeconds,
              costMillicents: job.estimatedCostMillicents,
            }
          : undefined,
    }))
  })

  const statusCard = (): GenUICardValue | null => tasksCard(tasks())
  const needsMeCard = (): GenUICardValue | null => attentionCard(tasks())
  const costCard = (): GenUICardValue | null => usageCard(tasks())

  // Answer task questions in the chat the user is already in, from their real
  // jobs. Returns null when there is nothing real to show, so the normal
  // response path is untouched.
  onCleanup(
    registerCardProvider((prompt) => {
      if (mentions(prompt, "needs me", "need me", "waiting on me", "approve")) {
        const card = needsMeCard()
        return card ? { card, text: "Here's what's waiting on you." } : null
      }
      // Triggers must be specific phrases, not common words. A bare "usage"
      // matched "usage footer race" and hijacked an unrelated test path —
      // substring matching on one-word triggers is how a provider silently
      // eats someone else's message.
      if (
        mentions(
          prompt,
          "how much have",
          "how much did",
          "task usage",
          "tasks cost",
          "task cost",
          "how much did my",
          "what did that cost"
        )
      ) {
        const card = costCard()
        return card ? { card, text: "Here's what that has used." } : null
      }
      if (
        mentions(
          prompt,
          "my tasks",
          "tasks running",
          "what's running",
          "whats running",
          "task status",
          "running tasks"
        )
      ) {
        const card = statusCard()
        return card ? { card, text: "Here's what Ditto is working on." } : null
      }
      return null
    })
  )

  return { tasks, statusCard, attentionCard: needsMeCard, usageCard: costCard }
}
