import { createEffect, onCleanup } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { type Connection, listConnections } from "@/api/connectors"
import { FLAG_CHAT_CONNECTORS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { useAuth } from "@/hooks/useAuth"
import {
  removeV2Notification,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"

/**
 * Surfaces broken chat-app connections in the notification inbox.
 *
 * A connection that fails — an expired Telegram session, a Slack token that
 * stopped working — lands in `status: "error"` and Settings → Apps labels it
 * "needs attention". That was the ONLY place it showed. Ditto quietly stops
 * ingesting that app's history and the user finds out by noticing memories are
 * missing, which is precisely the class of thing the inbox exists for.
 *
 * WHY THIS IS CLIENT-SIDE, given notify()'s warning that server-observable
 * events belong in the durable inbox: there is no backend producer for
 * connector errors. Nothing in pkg/services/chatconnect touches the
 * notifications service; the status is only ever READ by this client. So this
 * is not duplicating a server event — it is surfacing state that has no other
 * route to the user. A durable `connector_needs_attention` kind emitted at the
 * transition would be the better home, and needs a backend change to exist.
 */

/** `local:` keeps these clear of the `srv:` ids a durable refresh replaces. */
const notificationID = (provider: string) =>
  `local:connector-attention:${provider}`

/**
 * Which connections are actually asking for the user.
 *
 * Only `error`. A `disconnected` connection is one the user turned off, and
 * `pending` is mid-connect — neither is a problem, and notifying about them
 * would make the bell cry wolf on states the user already understands.
 */
export function connectionsNeedingAttention(
  connections: readonly Connection[]
): Connection[] {
  return connections.filter((connection) => connection.status === "error")
}

/** The label to show, preferring whatever the user would recognise. */
export function connectionLabel(connection: Connection): string {
  return connection.displayName.trim() || connection.provider
}

/**
 * Diff the previous attention set against the current one.
 *
 * Extracted as a pure function because CLEARING is the half most likely to
 * rot: a row that appears is obvious in testing, while a row that fails to
 * disappear after the user fixes their connector is invisible until someone
 * complains that the bell is stuck.
 */
export function reconcileAttention(
  previous: ReadonlySet<string>,
  current: readonly string[]
): { raise: string[]; clear: string[] } {
  const next = new Set(current)
  return {
    raise: current.slice(),
    clear: [...previous].filter((provider) => !next.has(provider)),
  }
}

/**
 * Mount ONCE, high in the authenticated shell.
 *
 * Reads `.data` only inside a createEffect — effects do not participate in
 * suspense — so this cannot blank the app-wide boundary the way an unguarded
 * render-time read on an always-mounted path would.
 */
export function useConnectorAttention() {
  const enabled = useFeature(FLAG_CHAT_CONNECTORS)
  const { user: authUser } = useAuth()

  const query = useQuery(() => ({
    queryKey: ["connector-attention", authUser()?.uid ?? ""],
    queryFn: async () => {
      const result = await listConnections()
      // Never reject: a failed poll must not surface as a broken connector,
      // and must not retry-storm behind the bell. Absence of data is not
      // evidence of an error state.
      return result.err ? [] : result.ok
    },
    enabled: enabled() && !!authUser()?.uid,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  }))

  // Track what we raised so recovery can clear it. A resolved problem should
  // disappear on its own rather than needing to be dismissed.
  let raised = new Set<string>()

  createEffect(() => {
    if (!enabled() || !query.isSuccess) return
    const attention = connectionsNeedingAttention(query.data ?? [])
    const { clear } = reconcileAttention(
      raised,
      attention.map((c) => c.provider)
    )

    // Recovery clears the row without the user dismissing it.
    for (const provider of clear) removeV2Notification(notificationID(provider))

    for (const connection of attention) {
      // Keyed by provider, so a re-check updates in place instead of stacking
      // a row every poll.
      upsertV2Notification({
        id: notificationID(connection.provider),
        kind: "mcp",
        title: `${connectionLabel(connection)} needs attention`,
        body: "Ditto stopped syncing this app. Reconnect it to resume.",
        href: "/settings/apps",
        severity: "warning",
        timestamp: Date.now(),
      })
    }
    raised = new Set(attention.map((c) => c.provider))
  })

  // Leaving the shell should not leave stale rows behind.
  onCleanup(() => {
    for (const provider of raised)
      removeV2Notification(notificationID(provider))
    raised = new Set()
  })

  return query
}
