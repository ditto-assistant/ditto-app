import { type Accessor, createEffect, createMemo } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  notificationList,
  notificationMembers,
} from "@/components/notifications/notificationList"
import {
  chatAgentNamesOf,
  publishChatAgentNames,
} from "@/components/notifications/notificationSenders"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useArtifactOwnerAgents } from "@/hooks/useChatAgents"
import { msg, useT } from "@/i18n"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { queryData } from "@/lib/queryData"

type Names = ReadonlyMap<string, string>

/**
 * Tells the notification list which agent each reply came from. A chat that
 * was listed once keeps its name after it is deleted. The rest are looked up
 * while the list is open, deleted agents included, so their replies never read
 * as Ditto's.
 */
export function useNotificationAgentNames(
  sessions: Accessor<readonly Session[]>,
  agents: Accessor<readonly ChatAgent[]>,
  listOpen: Accessor<boolean>
): void {
  const t = useT()
  const activeKgID = useActiveGraphKgID()

  const listed = createMemo<Names>(
    (before) =>
      new Map([...(before ?? []), ...chatAgentNamesOf(sessions(), agents())])
  )
  const unlistedIds = createMemo(() => {
    const kgID = activeKgID()
    const known = new Set(sessions().map(({ id }) => id))
    return [
      ...new Set(
        notificationList()
          .flatMap(notificationMembers)
          .flatMap(({ serverKind, thread }) =>
            serverKind === "turn_completed" &&
            thread &&
            thread.graphId === kgID &&
            !isMainAgentID(thread.sessionId) &&
            !known.has(thread.sessionId) &&
            !listed().has(thread.sessionId)
              ? [thread.sessionId]
              : []
          )
      ),
    ]
  })
  const lookup = useArtifactOwnerAgents(unlistedIds, {
    enabled: listOpen,
    includeDeleted: true,
  })
  const lookedUp = createMemo<Names>((before) => {
    const names = new Map(before ?? [])
    const found = queryData(lookup) ?? []
    for (const { id, kind, name } of found)
      // An outside chat (Telegram, Slack) is answered by Ditto.
      if (kind !== "connector" && kind !== "main" && name.trim())
        names.set(id, name.trim())
    return names
  })
  const unknown = createMemo<Names>(() => {
    // It starts out successful and empty, before anything was asked.
    if (!lookup.dataUpdatedAt || lookup.isFetching) return new Map()
    const found = new Set((queryData(lookup) ?? []).map(({ id }) => id))
    const label = t(msg("Unknown agent"))
    // The lookup takes 50 at most.
    return new Map(
      [...unlistedIds()]
        .sort()
        .slice(0, 50)
        .filter((id) => !found.has(id))
        .map((id) => [id, label])
    )
  })

  createEffect(
    () => new Map([...unknown(), ...lookedUp(), ...listed()]),
    publishChatAgentNames
  )
}
