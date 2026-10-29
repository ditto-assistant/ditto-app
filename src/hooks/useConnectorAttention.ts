import { createEffect, onCleanup } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { type Connection, listConnections } from "@/api/connectors"
import { FLAG_CHAT_CONNECTORS, FLAG_NOTIFICATIONS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { useGitHubStatus } from "@/hooks/useGitHub"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import {
  removeV2Notification,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"

/**
 * Surfaces apps in the "needs attention" state in the notification inbox.
 *
 * Settings → Apps has exactly TWO sources of that state, and they are
 * unrelated to each other — missing one is how the first version of this
 * shipped without covering GitHub, which is the one a real user hit:
 *
 *   chatAppStatus   -> connection.status === "error"      (listConnections)
 *   githubAppStatus -> status.reauthorizationRequired      (getGitHubStatus)
 *
 * Google has no attention state today. If a third source appears, it belongs
 * here too — the inbox should mirror the tab, not a subset of it.
 *
 * A connection that fails — an expired Telegram session, a Slack token that
 * stopped working — lands in `status: "error"` and Settings → Apps labels it
 * "needs attention". That was the ONLY place it showed. Ditto quietly stops
 * ingesting that app's history and the user finds out by noticing memories are
 * missing, which is precisely the class of thing the inbox exists for.
 *
 * Connection state is durable. A connector.connection.updated frame wakes
 * this query immediately; subscription/replay recovery and polling also read
 * it, so an offline client sees the same prompt when it returns.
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

/** GitHub's row is keyed separately — it is not a chat connection. */
const GITHUB_ID = "local:connector-attention:github"

/**
 * GitHub asks for the user when its OAuth grant needs renewing. Note this is
 * NOT "not connected": a user who never linked GitHub is not a problem to
 * report, only one whose working link has lapsed.
 */
export function githubNeedsAttention(
  status: { reauthorizationRequired?: boolean } | undefined
): boolean {
  return status?.reauthorizationRequired === true
}

/**
 * Mount ONCE, high in the authenticated shell.
 *
 * Reads `.data` only inside a createEffect — effects do not participate in
 * suspense — so this cannot blank the app-wide boundary the way an unguarded
 * render-time read on an always-mounted path would.
 */
export function useConnectorAttention() {
  const t = useT()
  const enabled = useFeature(FLAG_CHAT_CONNECTORS)
  const durableInbox = useFeature(FLAG_NOTIFICATIONS)
  const { user: authUser } = useAuth()

  const query = useQuery(() => ({
    queryKey: ["connector-attention", authUser()?.uid ?? ""],
    queryFn: async ({ queryKey }) => {
      const result = await listConnections()
      // Never reject: a failed poll must not retry-storm behind the bell. Keep
      // failure distinct from a successful empty list, though — a network
      // error is not evidence that every previously broken connector recovered.
      return result.err ? null : { uid: queryKey[1], connections: result.ok }
    },
    enabled: enabled() && !!authUser()?.uid,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  }))

  // Track what we raised so recovery can clear it. A resolved problem should
  // disappear on its own rather than needing to be dismissed.
  let raised = new Set<string>()
  let raisedScope = ""
  let resetAttentionReadState = true

  createEffect(
    () =>
      [
        authUser()?.uid,
        enabled(),
        durableInbox(),
        query.isSuccess
          ? query.data && {
              ...query.data,
              connections: query.data.connections.map((connection) => ({
                ...connection,
              })),
            }
          : undefined,
        t,
      ] as const,
    ([, , , data]) => {
      const uid = authUser()?.uid ?? ""
      if (raisedScope !== uid) {
        for (const provider of raised)
          removeV2Notification(notificationID(provider))
        raised = new Set()
        raisedScope = uid
        resetAttentionReadState = true
      }
      if (!enabled() || !uid) {
        for (const provider of raised)
          removeV2Notification(notificationID(provider))
        raised = new Set()
        return
      }
      if (!query.isSuccess || !data || data.uid !== uid) return
      // A revoked WhatsApp session has a durable, preference-gated server alert.
      // Keep the local fallback only while the durable inbox rollout is off.
      const attention = connectionsNeedingAttention(data.connections).filter(
        (connection) =>
          !(
            durableInbox() &&
            connection.provider === "whatsapp" &&
            connection.needsReconnect
          )
      )
      const { clear } = reconcileAttention(
        raised,
        attention.map((c) => c.provider)
      )

      // Recovery clears the row without the user dismissing it.
      for (const provider of clear)
        removeV2Notification(notificationID(provider), { resetReadState: true })

      for (const connection of attention) {
        // Reset after this account's state loads: the shell may have restored
        // its persisted seen set while changing notification scopes.
        if (resetAttentionReadState)
          removeV2Notification(notificationID(connection.provider), {
            resetReadState: true,
          })
        // Keyed by provider, so a re-check updates in place instead of stacking
        // a row every poll.
        upsertV2Notification({
          id: notificationID(connection.provider),
          kind: "mcp",
          title: connection.needsReconnect
            ? t(msg("Reconnect {{name}}"), {
                name:
                  connection.provider === "whatsapp"
                    ? "WhatsApp"
                    : connection.provider === "telegram"
                      ? "Telegram"
                      : connectionLabel(connection),
              })
            : t(msg("{{name}} needs attention"), {
                name: connectionLabel(connection),
              }),
          body: connection.needsReconnect
            ? t(
                msg(
                  "Reconnect {{name}} to resume updates. Your imported history is kept."
                ),
                {
                  name:
                    connection.provider === "whatsapp"
                      ? "WhatsApp"
                      : connection.provider === "telegram"
                        ? "Telegram"
                        : connectionLabel(connection),
                }
              )
            : t(
                msg(
                  "Ditto stopped syncing this app. Open Apps to check its connection."
                )
              ),
          href: "/settings/apps",
          severity: "warning",
          presentation: "inbox",
          timestamp: Date.now(),
        })
      }
      raised = new Set(attention.map((c) => c.provider))
      resetAttentionReadState = false
    }
  )

  // GitHub, whose attention state is reauthorizationRequired rather than a
  // connection status. NOT gated on chat_connectors — GitHub is not a chat
  // app, and gating it there is what made the first version miss it.
  const github = useGitHubStatus()
  let githubRaised = false
  let githubScope = ""
  let resetGitHubReadState = true
  createEffect(
    () =>
      [
        authUser()?.uid,
        github.isSuccess,
        github.isPlaceholderData,
        github.isSuccess ? { ...github.data } : undefined,
      ] as const,
    ([, , , data]) => {
      const uid = authUser()?.uid ?? ""
      if (githubScope !== uid) {
        removeV2Notification(GITHUB_ID)
        githubRaised = false
        githubScope = uid
        resetGitHubReadState = true
      }
      if (!uid || !github.isSuccess || github.isPlaceholderData) return
      const needsAuth = githubNeedsAttention(data)
      if (needsAuth) {
        if (resetGitHubReadState)
          removeV2Notification(GITHUB_ID, { resetReadState: true })
        upsertV2Notification({
          id: GITHUB_ID,
          kind: "mcp",
          title: "GitHub needs attention",
          body: "Reconnect to keep Ditto Code working.",
          href: "/settings/apps",
          severity: "warning",
          presentation: "inbox",
          timestamp: Date.now(),
        })
        githubRaised = true
        resetGitHubReadState = false
        return
      }
      if (githubRaised || resetGitHubReadState) {
        removeV2Notification(GITHUB_ID, { resetReadState: true })
        githubRaised = false
        resetGitHubReadState = false
      }
    }
  )

  // Leaving the shell should not leave stale rows behind.
  onCleanup(() => {
    for (const provider of raised)
      removeV2Notification(notificationID(provider))
    raised = new Set()
    removeV2Notification(GITHUB_ID)
    githubRaised = false
  })

  return query
}
