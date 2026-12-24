import { InAppBrowser } from "@capacitor/inappbrowser"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, refresh } from "solid-js"
import { toast } from "@/lib/toast"
import {
  Connection,
  Connector,
  ConnectorCredentials,
  connectProvider,
  disconnectConnection,
  listConnections,
  listConnectors,
} from "@/api/connectors"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH, FLAG_DISCORD } from "@/api/features"
import { connectorProjectionRevision } from "@/api/chatSocket"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useDiscordStatus } from "@/hooks/useDiscord"
import { useCachedFeature, useFeature } from "@/hooks/useFeatures"
import { useSlackStatus } from "@/hooks/useSlack"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { flexiblePlanRestricts } from "@/api/billingResources"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { track } from "@/lib/analytics"
import { announceConnectionBonus } from "@/lib/connectionBonus"
import {
  connectorOAuthRedirectUri,
  isBundledDesktopOrigin,
  savePendingConnectorOAuth,
  savePendingNativeConnectorOAuth,
  savePopupConnectorOAuth,
  usesNativeConnectorOAuth,
} from "@/lib/connectorOAuth"
import type { BotKind, ChatApp, ConnectStep } from "./ChatAppDialog"

// A remount should not fan out into another sidebar refresh for identical
// connections. Bound the reuse window so a missed import can still recover.
const recentRefresh = new WeakMap<
  ReturnType<typeof useQueryClient>,
  { uid: string; signature: string; at: number }
>()
const REFRESH_WINDOW_MS = 30_000

// Apps whose Ditto bot lives inside the chat app itself, in the order they
// appear. Everything else comes from the connector catalog, so a new
// server-side adapter shows up here without a frontend change.
const BOT_APPS: { id: string; kind: BotKind; name: string }[] = [
  { id: "slack", kind: "slack", name: "Slack" },
  { id: "discord", kind: "discord", name: "Discord" },
]

/**
 * The chat-app half of Settings → Apps: the connector catalog, the user's live
 * connections, and the Slack/Discord bot installs, merged into one entry per
 * app plus the actions a row or dialog can take.
 *
 * A hook rather than a component because the list and the dialog need the same
 * merged state, and the Apps tab renders them in different places.
 */
/** Where a disconnect was asked from. */
export interface DisconnectOptions {
  /** True when the request comes from an open drawer the question must cover. */
  drawerPriority?: boolean
}

export function useChatApps(
  options: {
    /** Where a connect failure happened, for the error drawer and its report. */
    where?: string
  } = {}
) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const resourceBilling = useResourceBilling()
  const requiresPaidPlan = () =>
    flexiblePlanRestricts(resourceBilling.snapshot(), "paidChatConnections")
  const { showConfirmationDialog } = useConfirmationDialog()
  const discordEnabled = useFeature(FLAG_DISCORD)
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const slackStatus = useSlackStatus()
  const discordStatus = useDiscordStatus()

  // A list load that NEVER rejects. These fetchers used to `throw result.err`
  // into their resources to mark them errored — but any read of an errored
  // Solid resource (`.latest` included, when there is no prior value) re-throws
  // inside whatever render touches it, and with no boundary short of the
  // chat-level one, a single failed request replaced the whole settings surface
  // with "Something went wrong — Reload Chat" (reported as: open Settings →
  // Apps, screen flashes, then dies; reload, same thing). The resources now
  // resolve to an outcome and the failure is surfaced as retryable state.
  type ListOutcome<T> = { ok: T } | { err: Error }
  const connectorsResource = createMemo<ListOutcome<Connector[]> | undefined>(
    async () => {
      const result = await listConnectors()
      return result.err ? { err: result.err } : { ok: result.ok }
    },
    { loadingValue: undefined }
  )
  const connectionsResource = createMemo<ListOutcome<Connection[]> | undefined>(
    async () => {
      const result = await listConnections()
      return result.err ? { err: result.err } : { ok: result.ok }
    },
    { loadingValue: undefined }
  )
  const refetchConnectors = () => refresh(connectorsResource)
  const refetchConnections = () => refresh(connectionsResource)

  let seenProjectionRevision = connectorProjectionRevision()
  createEffect(connectorProjectionRevision, (revision) => {
    if (revision === seenProjectionRevision) return
    seenProjectionRevision = revision
    void refetchConnections()
  })

  const unwrap = <T,>(outcome: ListOutcome<T> | undefined): T | null =>
    outcome && "ok" in outcome ? outcome.ok : null

  const connections = createMemo<Connection[]>((previous = []) => {
    // Retain the last good rows after a failed refresh so an open diagnostics
    // dialog and its poll can recover.
    const outcome = connectionsResource()
    return outcome && "ok" in outcome ? outcome.ok : previous
  })

  // Sessions own the Chats → Connections folders. Refresh them whenever the
  // set or sync state of live connectors changes, including the initial Apps
  // load for an already-paired account whose persisted sessions cache predates
  // the import. A signature guard keeps diagnostics polling from repeatedly
  // invalidating an unchanged sidebar, even after the remount window ends.
  let observed: { uid: string; signature: string } | undefined
  createEffect(
    () => ({
      uid: user()?.uid,
      lastSync: Math.max(
        0,
        ...connections()
          .filter((c) => c.status !== "disconnected")
          .map((c) =>
            c.lastSyncedAt instanceof Date ? c.lastSyncedAt.getTime() : Infinity
          )
      ),
      signature: connections()
        .filter((connection) => connection.status !== "disconnected")
        .map((connection) =>
          JSON.stringify([
            connection.id,
            connection.graphId,
            connection.status,
            connection.messageCount,
            connection.lastSyncedAt,
          ])
        )
        .sort()
        .join("|"),
    }),
    ({ uid, signature, lastSync }) => {
      if (!uid || !signature) {
        observed = undefined
        return
      }
      if (observed?.uid === uid && observed.signature === signature) return
      observed = { uid, signature }
      const previous = recentRefresh.get(queryClient)
      const at = Date.now()
      if (
        previous?.uid === uid &&
        previous.signature === signature &&
        at >= previous.at &&
        at - previous.at < REFRESH_WINDOW_MS
      )
        return
      recentRefresh.set(queryClient, { uid, signature, at })
      // Opening Settings should not reload a live sidebar just fetched after
      // the latest sync. Keep the full refresh for changes, unknown timestamps,
      // persisted data (zero updates), invalidations and older lists.
      if (!previous && Number.isFinite(lastSync) && lastSync > 0) {
        void queryClient.invalidateQueries({
          queryKey: ["sessions"],
          predicate: ({ state }) =>
            state.isInvalidated ||
            !state.dataUpdateCount ||
            state.status !== "success" ||
            state.dataUpdatedAt <= lastSync ||
            state.dataUpdatedAt > at ||
            at - state.dataUpdatedAt >= REFRESH_WINDOW_MS,
        })
        return
      }
      void queryClient.invalidateQueries({ queryKey: ["sessions"] })
    }
  )

  // Map provider id to its LIVE connection, so a row knows whether to offer
  // "Connect" or the connected state.
  //
  // Disconnecting is a soft delete server-side (status='disconnected',
  // credentials cleared) so ingested memories and the message-count history
  // survive, but the row keeps coming back from the list endpoint. Treating any
  // row as live left a disconnected connector showing Sync/Disconnect instead
  // of reverting to "Connect", making disconnect look like a no-op.
  const connectionByProvider = createMemo(() => {
    const map = new Map<string, Connection>()
    for (const conn of connections()) {
      if (conn.status === "disconnected") continue
      if (!map.has(conn.provider)) map.set(conn.provider, conn)
    }
    return map
  })

  // Keep the last good catalog through a refetch (the one after a granted
  // connection bonus, a retry): blanking it would drop every catalog-backed
  // row until the request lands. The async memo starts with an empty outcome
  // so the initial read never suspends the containing settings surface.
  const allConnectors = createMemo<Connector[]>(
    (previous = []) => unwrap(connectorsResource()) ?? previous
  )
  // Once loaded, retain the catalog through background refreshes and failures.
  const hasCatalog = createMemo<boolean>((previous = false) => {
    const outcome = connectorsResource()
    return previous || (!!outcome && "ok" in outcome)
  })

  const listError = createMemo<Error | null>(() => {
    for (const outcome of [connectorsResource(), connectionsResource()]) {
      if (outcome && "err" in outcome) return outcome.err
    }
    return null
  })

  const retryLists = () => {
    void refetchConnectors()
    void refetchConnections()
  }

  // Used by the open connection dialog only. Keep freshness scoped to the
  // diagnostics surface instead of polling every Apps row in the background.
  const refreshConnections = () => {
    if (!connectionsResource()) return
    void refetchConnections()
  }

  const botInstallCount = (kind: BotKind): number => {
    const status = kind === "slack" ? slackStatus : discordStatus
    if (status.isPending) return 0
    return status.data?.installs?.length ?? 0
  }

  // The Slack bot is always on; Discord's still rolls out behind its flag.
  const botEnabled = (kind: BotKind): boolean =>
    kind === "slack" || discordEnabled()

  /**
   * One entry per chat app, each merging the app's bot half and its
   * history-sync half. Bot-hosted apps lead (they are the ones users come here
   * for), then the rest of the catalog in the order the backend advertises it.
   */
  const apps = createMemo<ChatApp[]>(() => {
    const catalog = allConnectors()
    const byId = new Map(catalog.map((connector) => [connector.id, connector]))
    // A bot app leads the list even with no catalog entry (its bot is reason
    // enough to show it); one without its flag only appears if the catalog
    // advertises it, and then as sync-only.
    const order = [
      ...BOT_APPS.filter((bot) => byId.has(bot.id) || botEnabled(bot.kind)).map(
        (bot) => bot.id
      ),
      ...catalog.map((connector) => connector.id),
    ]

    const seen = new Set<string>()
    const entries: ChatApp[] = []
    for (const id of order) {
      if (seen.has(id)) continue
      seen.add(id)

      const connector = byId.get(id)
      const connection = connectionByProvider().get(id)
      const botApp = BOT_APPS.find((bot) => bot.id === id)
      const bot = botApp && botEnabled(botApp.kind) ? botApp.kind : null
      const installs = bot ? botInstallCount(bot) : 0

      // A connector the backend hasn't wired a live client for yet. The bot half
      // can still be live, so this only reads as "coming soon" when nothing is.
      const comingSoon = !!connector?.comingSoon || connector?.enabled === false

      entries.push({
        id,
        name: connector?.name ?? botApp?.name ?? id,
        logoKey: connector?.logoKey || id,
        description: connector?.description ?? "",
        connector,
        connection,
        bot,
        botInstalls: installs,
        connected: !!connection || installs > 0,
        needsAttention: connection?.status === "error",
        comingSoon,
      })
    }
    return entries
  })

  // Drives one round of the (possibly interactive) connect flow. Returns the
  // next challenge to present, "done" when the connection is live, or "error"
  // (toast already shown) so the form can let the user retry the same step.
  const handleConnect = async (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal,
    connectOptions: {
      /**
       * A pop-out opened in the person's click (openConnectorOAuthPopup). An
       * OAuth step loads there instead of leaving this tab (DITTO-2778).
       */
      oauthWindow?: Window | null
      /** Bypass system-browser OAuth and use the embedded Electron popup. */
      forcePopup?: boolean
    } = {}
  ): Promise<ConnectStep> => {
    const actorID = user()?.uid
    let billingSnapshot = resourceBilling.snapshot()
    // A cached refusal can predate a plan or seat change, so ask the server
    // before refusing. An unknown answer counts as restricted here too.
    if (flexiblePlanRestricts(billingSnapshot, "paidChatConnections")) {
      const result = await resourceBilling.query.refetch()
      // The answer belongs to the account that asked. After a switch, the same
      // details must not connect to the other account.
      if (signal?.aborted || user()?.uid !== actorID) return { kind: "error" }
      // A failed refetch still carries the old data; it is not an answer.
      if (result.isError || !result.data) {
        toast.error(t(msg("Unable to load billing status. Try again.")))
        return { kind: "error" }
      }
      billingSnapshot = result.data
    }
    // The backend gates every connect/reconnect before resolving the provider.
    // Existing connections remain readable/disconnectable, but do not bypass that gate.
    if (flexiblePlanRestricts(billingSnapshot, "paidChatConnections")) {
      toast.error(t(msg("This connection is unavailable for this account.")))
      return { kind: "error" }
    }
    track("connectors", { action: "connect_started", provider })
    const result = await connectProvider(provider, creds, signal)
    // A device-pairing poll may be cancelled when the user closes the form.
    // Ignore its result entirely: no toast, refetch, or success side effect is
    // allowed to resurrect a flow the user explicitly abandoned.
    if (signal?.aborted) return { kind: "error" }
    if (result.err) {
      track("connectors", { action: "connect_failed", provider })
      // The toast says what to do ("check the country code", "try again in 12
      // minutes") from the error's code, and carries its reference. The raw
      // error ("HTTP 422: ...") never reaches it (DITTO-1965).
      const name = apps().find((app) => app.id === provider)?.name ?? provider
      notifyError(result.err, t, {
        operation: t(msg("Couldn't connect {{provider}}"), { provider: name }),
        where: options.where ?? "Apps › Connect",
      })
      return { kind: "error", error: result.err }
    }
    let outcome = result.ok
    let challenge = outcome.challenge
    if (challenge?.kind === "oauth" && isBundledDesktopOrigin()) {
      const oauthBridge = window.dittoDesktop?.oauth
      if (!oauthBridge?.authorize) {
        track("connectors", { action: "connect_failed", provider })
        toast.error(t(msg("Couldn't finish connecting.")))
        return { kind: "error" }
      }
      if (signal?.aborted) return { kind: "error" }
      const flowId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const cancelOAuth = () => {
        void oauthBridge.cancel(flowId)
      }
      signal?.addEventListener("abort", cancelOAuth, { once: true })
      let authResult: Awaited<ReturnType<typeof oauthBridge.authorize>>
      const useSystemBrowser =
        !connectOptions.forcePopup && desktopSystemBrowserOAuth()
      try {
        authResult = await oauthBridge.authorize({
          authorizationUrl: challenge.prompt,
          redirectUri: connectorOAuthRedirectUri(provider),
          flowId,
          ...(useSystemBrowser
            ? { mode: "system-browser" as const, fallbackToPopup: true }
            : {}),
        })
      } finally {
        signal?.removeEventListener("abort", cancelOAuth)
      }
      if (signal?.aborted) return { kind: "error" }
      if (!authResult.ok) {
        if (authResult.code === "state_mismatch") {
          track("connectors", { action: "connect_failed", provider })
          toast.error(t(msg("Sign-in failed: invalid OAuth state")))
        } else if (authResult.code === "invalid") {
          track("connectors", { action: "connect_failed", provider })
          toast.error(t(msg("Couldn't finish connecting.")))
        } else if (authResult.code !== "cancelled") {
          track("connectors", { action: "connect_failed", provider })
          if (useSystemBrowser) {
            toast.error(
              t(
                msg(
                  "Browser sign-in didn't return to Ditto. You can retry in an in-app window."
                )
              ),
              {
                action: {
                  label: t(msg("Use in-app window")),
                  onClick: () => {
                    if (signal?.aborted) return
                    void handleConnect(provider, creds, signal, {
                      ...connectOptions,
                      forcePopup: true,
                    })
                  },
                },
              }
            )
          } else {
            toast.error(t(msg("Couldn't finish connecting.")))
          }
        }
        return { kind: "error" }
      }
      let callbackParams: URLSearchParams
      try {
        callbackParams = new URL(authResult.callbackUrl).searchParams
      } catch {
        track("connectors", { action: "connect_failed", provider })
        toast.error(t(msg("Couldn't finish connecting.")))
        return { kind: "error" }
      }
      const providerError = callbackParams.get("error")
      if (providerError) {
        track("connectors", { action: "connect_failed", provider })
        toast.error(
          providerError === "access_denied"
            ? t(msg("Authorization was cancelled."))
            : t(msg("The provider returned an error: {{error}}"), {
                error: providerError,
              })
        )
        return { kind: "error" }
      }
      const code = callbackParams.get("code")
      const oauthState = callbackParams.get("state") ?? ""
      let authorizeState: string | null = null
      try {
        authorizeState = new URL(challenge.prompt).searchParams.get("state")
      } catch {
        // A malformed authorization URL cannot be matched to this callback.
      }
      if (
        !code ||
        !oauthState ||
        !authorizeState ||
        oauthState !== authorizeState
      ) {
        track("connectors", { action: "connect_failed", provider })
        toast.error(t(msg("Couldn't finish connecting.")))
        return { kind: "error" }
      }
      const exchange = await connectProvider(
        provider,
        { code, oauthState, _state: challenge.state },
        signal
      )
      if (signal?.aborted) return { kind: "error" }
      if (exchange.err) {
        track("connectors", { action: "connect_failed", provider })
        const name = apps().find((app) => app.id === provider)?.name ?? provider
        notifyError(exchange.err, t, {
          operation: t(msg("Couldn't connect {{provider}}"), {
            provider: name,
          }),
          where: options.where ?? "Apps › Connect",
        })
        return { kind: "error", error: exchange.err }
      }
      outcome = exchange.ok
      challenge = outcome.challenge
    }
    if (challenge?.kind === "oauth" && usesNativeConnectorOAuth(provider)) {
      try {
        savePendingNativeConnectorOAuth(provider, challenge.prompt, {
          state: challenge.state,
        })
        await InAppBrowser.openInExternalBrowser({ url: challenge.prompt })
        return { kind: "oauth-opened" }
      } catch (error) {
        track("connectors", { action: "connect_failed", provider })
        notifyError(error, t, {
          operation: t(msg("Couldn't open the authorization page")),
          where: options.where ?? "Apps › Connect",
        })
        return { kind: "error" }
      }
    }
    if (challenge) {
      // An "oauth" challenge is a redirect, not an input: stash the encrypted
      // state for the callback screen, then leave for the authorize page.
      // Same-tab on purpose, since popups are unreliable on mobile and the
      // callback lands the user back on this tab's Apps view.
      if (challenge.kind === "oauth") {
        const popup = connectOptions.oauthWindow
        if (
          popup &&
          !popup.closed &&
          savePopupConnectorOAuth(provider, challenge.prompt, {
            state: challenge.state,
          })
        ) {
          popup.location.href = challenge.prompt
          return { kind: "oauth-opened" }
        }
        // The pop-out could not take the trip: this tab does, and the
        // pop-out must not stay behind on its blank page.
        if (popup && !popup.closed) popup.close()
        savePendingConnectorOAuth(provider, { state: challenge.state })
        window.location.href = challenge.prompt
      }
      return { kind: "challenge", challenge }
    }
    // Both fields are optional on ConnectOutcome: no challenge AND no connection
    // means the flow neither advanced nor completed. Treating that as success
    // would close the dialog and toast "Connected undefined" while nothing was
    // actually persisted, leaving the user with no way to tell it had failed.
    const conn = outcome.connection
    if (!conn) {
      track("connectors", { action: "connect_failed", provider })
      toast.error(
        t(msg("Couldn't connect {{provider}}: no connection was returned."), {
          provider,
        })
      )
      return { kind: "error" }
    }
    track("connectors", { action: "connect_succeeded", provider })
    const name = conn.displayName || conn.name || provider
    toast.success(t(msg("Connected {{name}}."), { name }))
    announceConnectionBonus(outcome.connectionBonus, name, t)
    void queryClient.invalidateQueries({ queryKey: ["sessions"] })
    void queryClient.invalidateQueries({ queryKey: ["connector-connections"] })
    void refetchConnections()
    void queryClient.invalidateQueries({ queryKey: ["connector-attention"] })
    // The catalog carries the bonus offer; a first connection uses it up.
    if (outcome.connectionBonus > 0) void refetchConnectors()
    return { kind: "done" }
  }

  const handleDisconnect = (
    conn: Connection,
    disconnectOptions: DisconnectOptions = {}
  ) => {
    const label = conn.displayName || conn.name || conn.provider
    showConfirmationDialog({
      // Asked from inside the app's drawer: replace the drawer while deciding.
      drawerPriority: disconnectOptions.drawerPriority,
      title: t(msg("Disconnect {{name}}?"), { name: label }),
      content: t(
        msg(
          "Ditto will stop reading from {{name}} and remove its agent. Your already-synced messages stay in your memory graph. You can reconnect anytime."
        ),
        { name: label }
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        void (async () => {
          track("connectors", {
            action: "disconnect",
            provider: conn.provider,
          })
          const result = await disconnectConnection(conn.id)
          if (result.err) {
            // Same contract as connect (DITTO-1965): the copy comes from the
            // error's code and carries its reference; the raw "HTTP 500: ..."
            // text never reaches the person. A stable id per connection makes
            // repeated attempts update one notification instead of stacking
            // a new one per tap (DITTO-2816).
            notifyError(result.err, t, {
              operation: t(msg("Couldn't disconnect {{name}}"), {
                name: label,
              }),
              where: options.where ?? "Apps › Disconnect",
              id: `connector-disconnect:${conn.id}`,
            })
            return
          }
          toast.success(t(msg("Disconnected {{name}}."), { name: label }))
          void queryClient.invalidateQueries({
            queryKey: ["connector-connections"],
          })
          void refetchConnections()
          void queryClient.invalidateQueries({
            queryKey: ["connector-attention"],
          })
        })()
      },
    })
  }

  return {
    apps,
    // Pending only until a catalog exists; a refresh keeps showing it.
    loading: () => !connectorsResource() && !hasCatalog(),
    error: listError,
    retryLists,
    refreshConnections,
    handleConnect,
    handleDisconnect,
    requiresPaidPlan,
    billingReady: () => resourceBilling.snapshot() !== undefined,
    billingError: () =>
      !resourceBilling.snapshot() && resourceBilling.query.isError,
    retryBilling: () => resourceBilling.query.refetch(),
  }
}
