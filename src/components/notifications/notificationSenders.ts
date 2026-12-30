import { createSignal } from "solid-js"
import { msg, type TranslateFn } from "@/i18n"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { activeBotFor } from "@/components/shell/activeBot"
import {
  canDismissNotification,
  needsYou,
  type Notification,
} from "./notificationList"

/** The agent of each chat this app has listed, by session id. */
const [chatAgentNames, setChatAgentNames] = createSignal<
  ReadonlyMap<string, string>
>(new Map())

export { chatAgentNames }

export function chatAgentNamesOf(
  sessions: readonly Session[],
  agents: readonly ChatAgent[]
): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  for (const { id } of sessions) {
    const name = activeBotFor(id, sessions, agents)?.name.trim()
    if (name) names.set(id, name)
  }
  return names
}

/** The list is outside the chats' provider, so the chat passes it the names. */
export function publishChatAgentNames(
  names: ReadonlyMap<string, string>
): void {
  setChatAgentNames((current) =>
    current.size === names.size &&
    [...names].every(([id, name]) => current.get(id) === name)
      ? current
      : names
  )
}

/**
 * An approval that was answered, or can't be any more. One that says why its
 * call was not run is news, so it stays in the list.
 */
export const isHandledApproval = (entry: Notification): boolean =>
  entry.kind === "tool_approval" &&
  !needsYou(entry) &&
  !entry.outcomeUnknown &&
  !entry.approvalNotice &&
  (entry.done === true || entry.actionable === false)

/** A row with something to do, or still to be settled, is never folded away. */
const standsAlone = (entry: Notification): boolean =>
  needsYou(entry) ||
  !canDismissNotification(entry) ||
  !!entry.outcomeUnknown ||
  !!entry.approvalNotice ||
  !!entry.feedback?.actions?.length ||
  !!entry.keyCredit

export type NotificationSender = {
  id: string
  name: string
  /** Newest first. */
  entries: Notification[]
}

function sender(
  entry: Notification,
  names: ReadonlyMap<string, string>,
  t: TranslateFn
): { id: string; name: string } {
  if (standsAlone(entry)) return { id: entry.id, name: entry.title }
  if (entry.groupKey)
    return { id: `group:${entry.groupKey}`, name: entry.title }
  if (entry.serverKind === "turn_completed") {
    const name = names.get(entry.thread?.sessionId ?? "") ?? "Ditto"
    return { id: `agent:${name}`, name }
  }
  switch (entry.kind) {
    case "agent_job":
      return { id: "kind:agent_job", name: t(msg("Tasks")) }
    case "workflow":
      return { id: "kind:workflow", name: t(msg("Workflows")) }
    case "friend":
      return { id: "kind:friend", name: t(msg("Friends")) }
    case "share":
      return { id: "kind:share", name: t(msg("Shared with you")) }
    case "memory":
      return { id: "kind:memory", name: t(msg("Memory")) }
    case "mcp":
      return { id: "kind:mcp", name: t(msg("Connections")) }
    case "feedback":
      return { id: "kind:feedback", name: t(msg("Your feedback")) }
    case "error":
      return { id: "kind:error", name: t(msg("Problems")) }
    default:
      return entry.serverId
        ? { id: "kind:system", name: "Ditto" }
        : { id: "kind:local", name: t(msg("This device")) }
  }
}

/** One group for each sender, in the order of its newest entry. */
export function groupBySender(
  entries: readonly Notification[],
  names: ReadonlyMap<string, string>,
  t: TranslateFn
): NotificationSender[] {
  const groups = new Map<string, NotificationSender>()
  for (const entry of [...entries].sort((a, b) => b.timestamp - a.timestamp)) {
    const { id, name } = sender(entry, names, t)
    const group = groups.get(id)
    if (group) group.entries.push(entry)
    else groups.set(id, { id, name, entries: [entry] })
  }
  return [...groups.values()]
}
