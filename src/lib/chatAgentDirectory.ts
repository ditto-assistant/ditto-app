import type { ChatAgent } from "@/api/chatAgents"

export type ChatAgentSort = "name" | "recent" | "conversations"

const names = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

/** Keep deliberate priorities stable; activity is opt-in in the settings directory. */
export function compareChatAgents(
  left: ChatAgent,
  right: ChatAgent,
  sort: ChatAgentSort
): number {
  const main = Number(right.kind === "main") - Number(left.kind === "main")
  if (main) return main
  const pinned = Number(right.pinned) - Number(left.pinned)
  if (pinned) return pinned
  if (sort === "recent") {
    const recent = activityTime(right) - activityTime(left)
    if (recent) return recent
  }
  if (sort === "conversations") {
    const count = right.threadCount - left.threadCount
    if (count) return count
  }
  return (
    names.compare(left.name.trim(), right.name.trim()) ||
    left.id.localeCompare(right.id)
  )
}

function activityTime(agent: ChatAgent): number {
  const activity = agent.lastActivityAt
  if (!activity) return 0
  // Persisted Query cache data is JSON and can retain ISO strings after hydration.
  const time =
    activity instanceof Date ? activity.getTime() : new Date(activity).getTime()
  return Number.isFinite(time) ? time : 0
}
