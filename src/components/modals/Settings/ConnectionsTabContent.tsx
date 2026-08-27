import { ChevronRight, Loader2, Plug, RefreshCw } from "lucide-solid"
import {
  Component,
  createMemo,
  createResource,
  createSignal,
  For,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  Connection,
  Connector,
  ConnectorCredentials,
  connectProvider,
  disconnectConnection,
  listConnections,
  listConnectors,
  syncConnection,
} from "@/api/connectors"
import { FLAG_CHAT_CONNECTORS, FLAG_DISCORD, FLAG_SLACK } from "@/api/features"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useDiscordStatus } from "@/hooks/useDiscord"
import { useFeature, useFeatures } from "@/hooks/useFeatures"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useSlackStatus } from "@/hooks/useSlack"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { savePendingConnectorOAuth } from "@/lib/connectorOAuth"
import {
  type BotKind,
  type ConnectionApp,
  ConnectionAppDialog,
  ConnectionStatusPill,
  type ConnectStep,
} from "./ConnectionAppDialog"
import { formatRelative } from "./passport/formatters"

// Apps whose Ditto bot lives inside the chat app itself, in the order they
// appear. Everything else comes from the connector catalog, so a new
// server-side adapter shows up here without a frontend change.
const BOT_APPS: { id: string; kind: BotKind; name: string }[] = [
  { id: "slack", kind: "slack", name: "Slack" },
  { id: "discord", kind: "discord", name: "Discord" },
]

function ConnectionsTabPanel() {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const slackEnabled = useFeature(FLAG_SLACK)
  const discordEnabled = useFeature(FLAG_DISCORD)
  const slackStatus = useSlackStatus()
  const discordStatus = useDiscordStatus()

  const [connectorsResource] = createResource(async () => {
    const result = await listConnectors()
    if (result.err) throw result.err
    return result.ok
  })

  const [connectionsResource, { refetch: refetchConnections }] = createResource(
    async () => {
      const result = await listConnections()
      if (result.err) throw result.err
      return result.ok
    }
  )

  // Which app's dialog is open, by provider id.
  const [openAppId, setOpenAppId] = createSignal<string | null>(null)
  // Per-connection in-flight sync ids, so each row spins independently.
  const [syncing, setSyncing] = createSignal<Set<string>>(new Set())

  const connections = createMemo<Connection[]>(() =>
    connectionsResource.loading ? [] : (connectionsResource() ?? [])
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

  const allConnectors = createMemo<Connector[]>(() =>
    connectorsResource.loading ? [] : (connectorsResource() ?? [])
  )

  const botInstallCount = (kind: BotKind): number => {
    const status = kind === "slack" ? slackStatus : discordStatus
    if (status.isLoading || status.isPending) return 0
    return status.data?.installs?.length ?? 0
  }

  const botEnabled = (kind: BotKind): boolean =>
    kind === "slack" ? slackEnabled() : discordEnabled()

  /**
   * The list the tab renders: one entry per chat app, each merging the app's
   * bot half and its history-sync half. Bot-hosted apps lead (they are the ones
   * users come here for), then the rest of the catalog in the order the backend
   * advertises it.
   */
  const apps = createMemo<ConnectionApp[]>(() => {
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
    const entries: ConnectionApp[] = []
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

  const setRowSyncing = (id: string, on: boolean) => {
    setSyncing((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  // Drives one round of the (possibly interactive) connect flow. Returns the
  // next challenge to present, "done" when the connection is live, or "error"
  // (toast already shown) so the form can let the user retry the same step.
  const handleConnect = async (
    provider: string,
    creds: ConnectorCredentials
  ): Promise<ConnectStep> => {
    track("connectors", { action: "connect_started", provider })
    const result = await connectProvider(provider, creds)
    if (result.err) {
      toast.error(
        t(msg("Couldn't connect {{provider}}: {{error}}"), {
          provider,
          error: result.err.message,
        })
      )
      return { kind: "error" }
    }
    const challenge = result.ok.challenge
    if (challenge) {
      // An "oauth" challenge is a redirect, not an input: stash the encrypted
      // state for the callback screen, then leave for the authorize page.
      // Same-tab on purpose, since popups are unreliable on mobile and the
      // callback lands the user back on this tab's Connections view.
      if (challenge.kind === "oauth") {
        savePendingConnectorOAuth(provider, { state: challenge.state })
        window.location.href = challenge.prompt
      }
      return { kind: "challenge", challenge }
    }
    // Both fields are optional on ConnectOutcome: no challenge AND no connection
    // means the flow neither advanced nor completed. Treating that as success
    // would close the dialog and toast "Connected undefined" while nothing was
    // actually persisted, leaving the user with no way to tell it had failed.
    const conn = result.ok.connection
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
    toast.success(
      t(msg("Connected {{name}}."), {
        name: conn.displayName || conn.name || provider,
      })
    )
    void refetchConnections()
    return { kind: "done" }
  }

  const handleSync = async (conn: Connection) => {
    setRowSyncing(conn.id, true)
    track("connectors", { action: "sync", provider: conn.provider })
    try {
      const result = await syncConnection(conn.id)
      if (result.err || !result.ok) {
        toast.error(
          t(msg("Sync failed: {{error}}"), {
            error: result.err?.message ?? t(msg("Unknown error")),
          })
        )
        return
      }
      const synced = result.ok.synced
      toast.success(
        synced > 0
          ? t(msg("Synced {{count}} new messages."), { count: synced })
          : t(msg("Already up to date."))
      )
      void refetchConnections()
    } finally {
      setRowSyncing(conn.id, false)
    }
  }

  const handleDisconnect = (conn: Connection) => {
    const label = conn.displayName || conn.name || conn.provider
    showConfirmationDialog({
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
          track("connectors", { action: "disconnect", provider: conn.provider })
          const result = await disconnectConnection(conn.id)
          if (result.err) {
            toast.error(
              t(msg("Couldn't disconnect: {{error}}"), {
                error: result.err.message,
              })
            )
            return
          }
          toast.success(t(msg("Disconnected {{name}}."), { name: label }))
          void refetchConnections()
        })()
      },
    })
  }

  const openApp = createMemo<ConnectionApp | null>(
    () => apps().find((app) => app.id === openAppId()) ?? null
  )

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={<T>Connections</T>}
        description={
          <T>
            Connect the chat apps you already use. Each one syncs its history
            into Ditto's memory and can host a Ditto you talk to in the app.
          </T>
        }
      />

      <V2SettingsGroup
        title={<T>Chat apps</T>}
        description={
          <T>
            Open an app to connect it or change its settings. Sync pulls new
            messages right away.
          </T>
        }
      >
        <Show
          when={!connectorsResource.loading}
          fallback={
            <div class="v2-settings-loading-list">
              <Skeleton class="h-[68px] w-full rounded-none" />
              <Skeleton class="h-[68px] w-full rounded-none" />
              <Skeleton class="h-[68px] w-full rounded-none" />
            </div>
          }
        >
          <Show
            when={apps().length > 0}
            fallback={
              <V2SettingsEmpty
                icon={<Plug class="h-5 w-5" />}
                title={<T>No chat apps available</T>}
                description={<T>Check back soon for supported services.</T>}
              />
            }
          >
            <For each={apps()}>
              {(app) => (
                <ConnectionAppRow
                  app={app}
                  syncing={syncing().has(app.connection?.id ?? "")}
                  onOpen={() => setOpenAppId(app.id)}
                  onSync={handleSync}
                />
              )}
            </For>
          </Show>
        </Show>
      </V2SettingsGroup>

      <ConnectionAppDialog
        app={openApp()}
        syncing={syncing().has(openApp()?.connection?.id ?? "")}
        onOpenChange={(open) => {
          if (!open) setOpenAppId(null)
        }}
        onConnect={async (provider, creds) => {
          const step = await handleConnect(provider, creds)
          if (step.kind === "done") setOpenAppId(null)
          return step
        }}
        onSync={handleSync}
        onDisconnect={handleDisconnect}
      />
    </V2SettingsPage>
  )
}

/**
 * One app in the list: what it is, whether it's connected, and the one action
 * worth doing without opening anything (Sync).
 *
 * The name is a stretched link, so the whole row opens the app's dialog while
 * Sync stays its own button. Nesting Sync inside a row-wide button would be
 * invalid markup and would make the two targets ambiguous to a screen reader.
 */
const ConnectionAppRow: Component<{
  app: ConnectionApp
  syncing: boolean
  onOpen: () => void
  onSync: (conn: Connection) => void
}> = (props) => {
  const t = useT()

  const summary = (): string => {
    const parts: string[] = []
    const installs = props.app.botInstalls
    if (props.app.bot === "slack" && installs > 0) {
      parts.push(
        installs === 1
          ? t(msg("1 workspace"))
          : t(msg("{{count}} workspaces"), { count: installs })
      )
    }
    if (props.app.bot === "discord" && installs > 0) {
      parts.push(
        installs === 1
          ? t(msg("1 server"))
          : t(msg("{{count}} servers"), { count: installs })
      )
    }
    const conn = props.app.connection
    if (conn) {
      parts.push(
        t(msg("{{count}} messages"), {
          count: conn.messageCount.toLocaleString(),
        })
      )
      if (conn.lastSyncedAt) {
        parts.push(
          t(msg("synced {{when}}"), { when: formatRelative(conn.lastSyncedAt) })
        )
      }
    }
    if (parts.length > 0) return parts.join(" · ")
    // Nothing live yet: say what the app would do. The pill already carries
    // "Coming soon" / "Not connected", so repeating it here wastes the line.
    if (props.app.description) return props.app.description
    if (props.app.comingSoon) return t(msg("Support is on the way."))
    return t(msg("Not connected yet."))
  }

  return (
    <div class="v2-settings-row v2-connection-row">
      <ConnectorLogo
        avatar
        logoKey={props.app.logoKey}
        provider={props.app.id}
        size={22}
      />
      <span class="v2-settings-row-copy">
        <span class="v2-settings-row-title">{props.app.name}</span>
        <span class="v2-settings-row-description">{summary()}</span>
      </span>
      {/* A real element rather than a ::after on the name. Generated content is
          returned by elementFromPoint but does not receive the click here, so
          the stretched link only worked on the name text itself — the rest of
          the row was dead, which is most of it on a phone. */}
      <button
        type="button"
        class="v2-connection-row-open"
        aria-haspopup="dialog"
        aria-label={t(msg("Open {{name}}"), { name: props.app.name })}
        onClick={props.onOpen}
      />
      {/* Only Sync lifts above the stretched link. Raising the whole cluster
          would make the status pill and chevron dead spots, when clicking them
          should open the app like the rest of the row. */}
      <span class="v2-settings-row-action">
        <Show when={props.app.connection}>
          {(conn) => (
            <Button
              size="sm"
              variant="outline"
              class="relative z-10"
              onClick={() => props.onSync(conn())}
              disabled={props.syncing}
              aria-label={t(msg("Sync {{name}}"), { name: props.app.name })}
            >
              <Show
                when={props.syncing}
                fallback={<RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />}
              >
                <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              </Show>
              <T>Sync</T>
            </Button>
          )}
        </Show>
        <ConnectionStatusPill app={props.app} />
        <ChevronRight
          class="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </span>
    </div>
  )
}

/**
 * Flag gate for the Connections tab.
 *
 * The nav filter in Settings.tsx already hides this tab when the flag is off,
 * but the id is deep-linkable (?tab=connections), so without this a user
 * without the flag could still land here and fire requests the backend 403s.
 * Rendering the panel only when the flag resolves true also keeps every
 * connector request behind the gate, since the panel fetches on mount.
 *
 * Guarded on isSuccess rather than "not loading": a pending read must not flash
 * the surface to users who are about to lose it.
 */
export default function ConnectionsTabContent() {
  const features = useFeatures()
  const enabled = (): boolean =>
    features.isSuccess &&
    features.data?.features?.[FLAG_CHAT_CONNECTORS] === true

  return (
    <Show
      when={enabled()}
      fallback={
        <V2SettingsPage>
          <V2SettingsGroup>
            <V2SettingsEmpty
              icon={<Plug class="h-5 w-5" />}
              title={<T>Connections unavailable</T>}
              description={
                <T>
                  Direct chat connections aren't enabled for this account. You
                  can still connect supported services from Apps.
                </T>
              }
              action={
                <Button
                  variant="outline"
                  onClick={() => setSettingsSurfaceTab("apps")}
                >
                  <Plug class="h-4 w-4" />
                  <T>Browse available apps</T>
                </Button>
              }
            />
          </V2SettingsGroup>
        </V2SettingsPage>
      }
    >
      <ConnectionsTabPanel />
    </Show>
  )
}
