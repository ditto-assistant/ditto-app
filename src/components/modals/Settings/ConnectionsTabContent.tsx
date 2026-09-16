import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { createStore, reconcile } from "solid-js/store"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Challenge,
  Connection,
  Connector,
  ConnectorAuthKind,
  connectorAuthMethods,
  ConnectorCredentials,
  connectProvider,
  disconnectConnection,
  listConnections,
  listConnectors,
  syncConnection,
} from "@/api/connectors"
import { FLAG_CHAT_CONNECTORS } from "@/api/features"
import { connectorProjectionRevision } from "@/api/chatSocket"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import QRCodeImage from "@/components/connectors/QRCodeImage"
import { DiscordSection, SlackSection } from "./AppsTabContent"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { isLikelyE164, PhoneInput } from "@/components/ui/phone-input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeatures } from "@/hooks/useFeatures"
import { useAuth } from "@/hooks/useAuth"
import { track } from "@/lib/analytics"
import {
  connectorOAuthRedirectUri,
  savePendingConnectorOAuth,
} from "@/lib/connectorOAuth"
import {
  DITTO_DESKTOP_DOWNLOAD_URL,
  GOOGLE_MESSAGES_SIGN_IN_URL,
  PAIRING_POLL_INTERVAL_MS,
  parseGoogleMessagesCookies,
} from "@/lib/googleMessagesPairing"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import { formatRelative } from "./passport/formatters"

// One round of the connect flow: advance to a challenge, finish, or fail
// (retryable). Returned by handleConnect so ConnectForm can drive the loop.
export type ConnectStep =
  | { kind: "challenge"; challenge: Challenge }
  | { kind: "done" }
  | { kind: "error" }

function ConnectionsTabPanel() {
  const { showConfirmationDialog } = useConfirmationDialog()
  const [openForm, setOpenForm] = createSignal<string | null>(null)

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
  const [connectorStore, setConnectorStore] = createStore<{
    items: Connector[]
  }>({
    items: [],
  })
  const [connectionStore, setConnectionStore] = createStore<{
    items: Connection[]
  }>({ items: [] })
  createEffect(() => {
    const error = connectorsResource.error
    if (error) {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setConnectorStore("items", [])
        setOpenForm(null)
      }
      return
    }
    const data = connectorsResource()
    if (data !== undefined)
      setConnectorStore("items", reconcile(data, { key: "id" }))
  })
  createEffect(() => {
    const error = connectionsResource.error
    if (error) {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setConnectionStore("items", [])
        setOpenForm(null)
      }
      return
    }
    const data = connectionsResource()
    if (data !== undefined)
      setConnectionStore("items", reconcile(data, { key: "id" }))
  })

  let seenProjectionRevision = connectorProjectionRevision()
  createEffect(() => {
    const revision = connectorProjectionRevision()
    if (revision === seenProjectionRevision) return
    seenProjectionRevision = revision
    void refetchConnections()
  })

  // Per-connection in-flight sync ids, so each row spins independently.
  const [syncing, setSyncing] = createSignal<Set<string>>(new Set())

  const connections = () => connectionStore.items

  // Map provider id -> its LIVE connection, so a card knows whether to offer
  // "Connect" or the connected state.
  //
  // Disconnecting is a soft delete server-side (status='disconnected',
  // credentials cleared) so ingested memories and the message-count history
  // survive — but the row keeps coming back from the list endpoint. Treating
  // any row as live left a disconnected connector showing Sync/Disconnect
  // instead of reverting to "Connect", making disconnect look like a no-op.
  const connectionByProvider = createMemo(() => {
    const map = new Map<string, Connection>()
    for (const conn of connections()) {
      if (conn.status === "disconnected") continue
      if (!map.has(conn.provider)) map.set(conn.provider, conn)
    }
    return map
  })

  // Providers whose Ditto bot lives inside the chat app itself. Their panel
  // owns the card (install, workspace settings, disconnect) and nests the sync
  // connector inside, so the catalog grid must not list them a second time.
  const BOT_PROVIDERS = new Set(["slack", "discord"])
  const allConnectors = () => connectorStore.items
  const connectorById = (id: string): Connector | undefined =>
    allConnectors().find((c) => c.id === id)
  const syncOnlyConnectors = createMemo(() =>
    allConnectors().filter((c) => !BOT_PROVIDERS.has(c.id))
  )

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
    // Only the first round starts a connect; a challenge answer or a pairing
    // poll (which repeats every few seconds) continues the same one.
    if (!("_state" in creds)) {
      track("connectors", { action: "connect_started", provider })
    }
    const result = await connectProvider(provider, creds)
    if (result.err) {
      toast.error(`Couldn't connect ${provider}: ${result.err.message}`)
      return { kind: "error" }
    }
    if (result.ok.challenge) {
      return { kind: "challenge", challenge: result.ok.challenge }
    }
    // Both fields are optional on ConnectOutcome: no challenge AND no connection
    // means the flow neither advanced nor completed. Treating that as success
    // would close the form and toast "Connected undefined" while nothing was
    // actually persisted, leaving the user with no way to tell it had failed.
    const conn = result.ok.connection
    if (!conn) {
      track("connectors", { action: "connect_failed", provider })
      toast.error(`Couldn't connect ${provider}: no connection was returned.`)
      return { kind: "error" }
    }
    track("connectors", { action: "connect_succeeded", provider })
    toast.success(`Connected ${conn.displayName || conn.name || provider}.`)
    setOpenForm(null)
    void refetchConnections()
    return { kind: "done" }
  }

  const handleSync = async (conn: Connection) => {
    setRowSyncing(conn.id, true)
    track("connectors", { action: "sync", provider: conn.provider })
    try {
      const result = await syncConnection(conn.id)
      if (result.err || !result.ok) {
        toast.error(`Sync failed: ${result.err?.message ?? "Unknown error"}`)
        return
      }
      const synced = result.ok.synced
      toast.success(
        synced > 0
          ? `Synced ${synced} new ${synced === 1 ? "message" : "messages"}.`
          : "Already up to date."
      )
      void refetchConnections()
    } finally {
      setRowSyncing(conn.id, false)
    }
  }

  const handleDisconnect = (conn: Connection) => {
    const label = conn.displayName || conn.name || conn.provider
    showConfirmationDialog({
      title: `Disconnect ${label}?`,
      content: `Ditto will stop reading from ${label} and remove its agent. Your already-synced messages stay in your memory graph. You can reconnect anytime.`,
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      onConfirm: () => {
        void (async () => {
          track("connectors", {
            action: "disconnect",
            provider: conn.provider,
          })
          const result = await disconnectConnection(conn.id)
          if (result.err) {
            toast.error(`Couldn't disconnect: ${result.err.message}`)
            return
          }
          toast.success(`Disconnected ${label}.`)
          void refetchConnections()
        })()
      },
    })
  }

  return (
    <div class="space-y-4 p-4 sm:p-6">
      <header class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Plug class="h-5 w-5" aria-hidden="true" />
        </div>
        <div class="space-y-1">
          <h2 class="text-lg font-semibold tracking-tight">Connections</h2>
          <p class="text-sm text-muted-foreground">
            Connect your chat apps so Ditto can read them. Each connected app
            becomes its own agent, with its own memory graph, that you can talk
            to and search, right alongside Ditto.
          </p>
        </div>
      </header>

      {/* Chat apps that host a Ditto bot. Slack and Discord are two-sided —
          Ditto lives IN the app (mentions, DMs, slash commands) and can also
          sync history back — so their bot panel owns the card and the matching
          connector is nested inside it as "History sync". A service must not
          appear twice in this tab, so these providers are excluded from the
          catalog grid below. */}
      <SlackSection>
        <ConnectorSyncBlock
          connector={connectorById("slack")}
          connection={connectionByProvider().get("slack")}
          formOpen={openForm() === "slack"}
          onToggleForm={() =>
            setOpenForm((cur) => (cur === "slack" ? null : "slack"))
          }
          onConnect={handleConnect}
          onSync={handleSync}
          onDisconnect={handleDisconnect}
          syncing={syncing().has(connectionByProvider().get("slack")?.id ?? "")}
        />
      </SlackSection>
      <DiscordSection>
        <ConnectorSyncBlock
          connector={connectorById("discord")}
          connection={connectionByProvider().get("discord")}
          formOpen={openForm() === "discord"}
          onToggleForm={() =>
            setOpenForm((cur) => (cur === "discord" ? null : "discord"))
          }
          onConnect={handleConnect}
          onSync={handleSync}
          onDisconnect={handleDisconnect}
          syncing={syncing().has(
            connectionByProvider().get("discord")?.id ?? ""
          )}
        />
      </DiscordSection>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">Available connections</CardTitle>
        </CardHeader>
        <CardContent>
          <Show
            when={!connectorsResource.loading}
            fallback={
              <div class="grid gap-3 sm:grid-cols-2">
                <Skeleton class="h-28 w-full" />
                <Skeleton class="h-28 w-full" />
              </div>
            }
          >
            <Show
              when={syncOnlyConnectors().length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  No connectors are available yet. Check back soon.
                </p>
              }
            >
              <div class="grid gap-3 sm:grid-cols-2">
                <For each={syncOnlyConnectors()}>
                  {(connector) => (
                    <ConnectorCard
                      connector={connector}
                      connection={connectionByProvider().get(connector.id)}
                      formOpen={openForm() === connector.id}
                      onToggleForm={() =>
                        setOpenForm((cur) =>
                          cur === connector.id ? null : connector.id
                        )
                      }
                      onConnect={handleConnect}
                      onSync={handleSync}
                      onDisconnect={handleDisconnect}
                      syncing={syncing().has(
                        connectionByProvider().get(connector.id)?.id ?? ""
                      )}
                    />
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </CardContent>
      </Card>

      <Show when={connections().length > 0}>
        <Card>
          <CardHeader>
            <CardTitle class="text-base">Your app agents</CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <p class="text-xs text-muted-foreground">
              Each connection is a per-app agent with its own brand and memory
              graph.
            </p>
            <For each={connections()}>
              {(conn) => <AppAgentRow connection={conn} />}
            </For>
          </CardContent>
        </Card>
      </Show>
    </div>
  )
}

// One per-app agent row, rendered with the app's brand logo (not the robot
// face). This mirrors how a connected chat-app agent should appear wherever
// agents are listed/selected — see the TODO in KnowledgeGraphSelector for
// hooking these into the chat graph picker.
const AppAgentRow: Component<{ connection: Connection }> = (props) => (
  <div class="flex items-center gap-3 rounded-md border bg-card px-3 py-2">
    <ConnectorLogo
      avatar
      logoKey={props.connection.logoKey}
      provider={props.connection.provider}
      size={20}
    />
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {props.connection.displayName ||
          props.connection.name ||
          props.connection.provider}
      </p>
      <p class="truncate text-xs text-muted-foreground">
        {props.connection.messageCount.toLocaleString()} messages
        <Show when={props.connection.lastSyncedAt}>
          {(date) => <> · synced {formatRelative(date())}</>}
        </Show>
      </p>
    </div>
    <StatusBadge status={props.connection.status} />
  </div>
)

const StatusBadge: Component<{ status: Connection["status"] }> = (props) => {
  const styles = (): string => {
    switch (props.status) {
      case "active":
        return "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      case "error":
        return "border-destructive/30 bg-destructive/10 text-destructive"
      case "pending":
        return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
      default:
        return "border-border bg-muted text-muted-foreground"
    }
  }
  return (
    <span
      class={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
        styles()
      )}
    >
      {props.status}
    </span>
  )
}

/**
 * History sync for a chat app that also hosts a Ditto bot (Slack, Discord).
 *
 * Same actions as a ConnectorCard (connect / sync / disconnect) with the card
 * chrome stripped, because it renders INSIDE the bot panel — a nested card
 * would read as a second, competing integration. Renders nothing at all when
 * the backend hasn't enabled the connector (no operator credentials), so the
 * bot panel degrades to exactly what it was before this feature existed.
 * Copy comes from the connector's own catalog metadata, so each provider
 * describes its actual scope (e.g. Discord: server channels only, no DMs).
 */
const ConnectorSyncBlock: Component<{
  connector?: Connector
  connection?: Connection
  formOpen: boolean
  syncing: boolean
  onToggleForm: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
  onSync: (conn: Connection) => void
  onDisconnect: (conn: Connection) => void
}> = (props) => {
  return (
    <Show when={props.connector?.enabled ? props.connector : null}>
      {(connector) => (
        <div class="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div class="flex items-start justify-between gap-3">
            <div class="space-y-0.5">
              <p class="text-sm font-medium">History sync</p>
              <p class="text-xs text-muted-foreground">
                {props.connector?.description ??
                  "Bring your conversations into Ditto's memory."}{" "}
                Read-only — separate from the bot above, and you choose when to
                sync.
              </p>
            </div>
            <Show
              when={props.connection}
              fallback={
                <Button
                  size="sm"
                  variant="outline"
                  class="shrink-0"
                  onClick={props.onToggleForm}
                >
                  <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                  {props.formOpen ? "Cancel" : "Set up"}
                </Button>
              }
            >
              {(conn) => (
                <div class="flex shrink-0 items-center gap-1.5">
                  <StatusBadge status={conn().status} />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => props.onSync(conn())}
                    disabled={props.syncing}
                  >
                    <Show
                      when={props.syncing}
                      fallback={
                        <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                      }
                    >
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    Sync
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => props.onDisconnect(conn())}
                    aria-label={`Disconnect ${props.connector?.name ?? "chat"} history sync`}
                  >
                    <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              )}
            </Show>
          </div>
          <Show when={props.connection}>
            {(conn) => (
              <p class="text-xs text-muted-foreground">
                {conn().messageCount} messages
                <Show when={conn().lastSyncedAt}>
                  {(ts) => <> · last synced {formatRelative(ts())}</>}
                </Show>
              </p>
            )}
          </Show>
          <Show when={props.formOpen && !props.connection}>
            <ConnectForm
              connector={connector()}
              onCancel={props.onToggleForm}
              onConnect={props.onConnect}
            />
          </Show>
        </div>
      )}
    </Show>
  )
}

const ConnectorCard: Component<{
  connector: Connector
  connection?: Connection
  formOpen: boolean
  syncing: boolean
  onToggleForm: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
  onSync: (conn: Connection) => void
  onDisconnect: (conn: Connection) => void
}> = (props) => {
  const logoKey = () => props.connector.logoKey || props.connector.id
  // A scaffolded provider whose live client isn't wired yet: render a "coming
  // soon" state instead of a connect form.
  const isComingSoon = () =>
    props.connector.comingSoon || props.connector.enabled === false

  return (
    <div class="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div class="flex items-start gap-3">
        <ConnectorLogo
          avatar
          logoKey={logoKey()}
          provider={props.connector.id}
          size={22}
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <p class="truncate text-sm font-semibold">{props.connector.name}</p>
            <Show when={props.connection}>
              <StatusBadge status={props.connection!.status} />
            </Show>
          </div>
          <Show when={props.connector.description}>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {props.connector.description}
            </p>
          </Show>
        </div>
      </div>

      <Switch>
        {/* Connected: show counts + sync/disconnect controls. */}
        <Match when={props.connection}>
          <div class="space-y-2">
            <p class="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 class="h-3.5 w-3.5" aria-hidden="true" />
              Connected · {props.connection!.messageCount.toLocaleString()}{" "}
              messages
              <Show when={props.connection!.lastSyncedAt}>
                {(date) => (
                  <span class="text-muted-foreground">
                    · last synced {formatRelative(date())}
                  </span>
                )}
              </Show>
            </p>
            <Show when={props.connection!.lastError}>
              <p
                class="flex items-start gap-1.5 text-xs text-destructive"
                role="alert"
              >
                <AlertTriangle
                  class="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                {props.connection!.lastError}
              </p>
            </Show>
            <div class="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => props.onSync(props.connection!)}
                disabled={props.syncing}
              >
                <Show
                  when={props.syncing}
                  fallback={
                    <>
                      <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                      Sync
                    </>
                  }
                >
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Syncing…
                </Show>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="text-muted-foreground hover:text-destructive"
                onClick={() => props.onDisconnect(props.connection!)}
                disabled={props.syncing}
              >
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                Disconnect
              </Button>
            </div>
          </div>
        </Match>

        {/* Not connected + coming soon: the live client isn't wired yet, so show
            a disabled state plus a link to the provider's setup docs. */}
        <Match when={!props.connection && isComingSoon()}>
          <div class="flex items-center justify-between gap-2">
            <Show when={props.connector.setupUrl}>
              <a
                href={props.connector.setupUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                Setup
                <ExternalLink class="h-3 w-3" aria-hidden="true" />
              </a>
            </Show>
            <Button size="sm" variant="secondary" disabled class="ml-auto">
              Coming soon
            </Button>
          </div>
        </Match>

        {/* Not connected + available: a Connect button that reveals the form. */}
        <Match when={!props.connection}>
          <Show
            when={props.formOpen}
            fallback={
              <div class="flex justify-end">
                <Button size="sm" onClick={props.onToggleForm}>
                  <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                  Connect
                </Button>
              </div>
            }
          >
            <ConnectForm
              connector={props.connector}
              onCancel={props.onToggleForm}
              onConnect={props.onConnect}
            />
          </Show>
        </Match>
      </Switch>
    </div>
  )
}

// Human labels for the auth flows a connector can offer, used by the
// "Use … instead" fallback links. The "cookies" flow is Google Messages'
// Google Account pairing (done from Ditto Desktop; pasting cookies is the
// demoted fallback here), so it is labelled as such.
const AUTH_METHOD_LABELS: Record<ConnectorAuthKind, string> = {
  cookies: "Google Account sign-in",
  qr: "a QR code",
  phone: "a phone number",
  oauth: "sign-in",
  token: "a token",
  unknown: "another method",
}

// A device-pairing wait: the backend shows something (a QR code, an emoji)
// and the client polls by echoing "1" under `field` until the phone confirms.
const isPairingWait = (ch: Challenge | null): ch is Challenge =>
  !!ch && ch.field === "poll" && (ch.kind === "qr" || ch.kind === "emoji")

// What to do on the phone while a pairing wait is showing. Per provider,
// because each app hides its pairing screen somewhere different.
const pairingInstructions = (connector: Connector, kind: string): string => {
  if (connector.id === "googlemessages") {
    return kind === "emoji"
      ? "Google Messages on your phone will ask you to confirm a new device. Tap this emoji there to finish pairing."
      : "On your phone, open Google Messages, tap your profile picture, choose Device pairing, then QR code scanner, and scan this code."
  }
  if (connector.id === "whatsapp") {
    return "On your phone, open WhatsApp, go to Settings, Linked devices, Link a device, and scan this code."
  }
  return kind === "emoji"
    ? `Confirm this emoji in ${connector.name} on your phone.`
    : `Scan this code from ${connector.name}'s device-linking screen on your phone.`
}

// What the QR fallback is about to do, shown before the code is requested.
const qrIntro = (connector: Connector): string => {
  if (connector.id === "googlemessages") {
    return "Ditto will show a QR code to scan from Google Messages on your phone (profile picture, Device pairing, QR code scanner). If your phone only offers Google Account pairing, use Google Account sign-in from Ditto Desktop instead."
  }
  if (connector.id === "whatsapp") {
    return "Ditto will show a QR code to scan from WhatsApp on your phone (Settings, Linked devices, Link a device)."
  }
  return `Ditto will show a QR code to scan from ${connector.name}'s device-linking screen on your phone.`
}

// Inline credential form, shaped by the connector's auth flow. Drives the
// (possibly interactive) connect flow: it starts with the provider's initial
// input (phone / cookies / nothing for QR), then follows any AuthChallenge
// rounds (Telegram's login code, then 2FA password; a device-pairing wait
// that polls until the phone confirms) until connected.
//
// A connector may offer more than one flow (Google Messages: QR by default,
// Google Account sign-in via Ditto Desktop with cookie paste as a demoted
// fallback). The form opens on the preferred one and offers the others as
// "Use … instead" links until a flow is underway.
export const ConnectForm: Component<{
  connector: Connector
  onCancel: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
}> = (props) => {
  const [submitting, setSubmitting] = createSignal(false)

  const authMethods = createMemo(() => connectorAuthMethods(props.connector))
  const [method, setMethod] = createSignal<ConnectorAuthKind>(
    authMethods()[0] ?? props.connector.authKind
  )
  const alternateMethods = createMemo(() =>
    authMethods().filter((kind) => kind !== method())
  )

  // Initial inputs.
  const [phone, setPhone] = createSignal("") // phone (Telegram), E.164 from PhoneInput
  const [cookieText, setCookieText] = createSignal("") // cookies (Google Messages)
  // The paste box is a last resort behind a disclosure: the supported way to
  // do Google Account pairing is Ditto Desktop, which captures the sign-in.
  const [showCookiePaste, setShowCookiePaste] = createSignal(false)
  // Parsed client-side so the form can say exactly which Google cookie is
  // missing before anything is sent; the backend re-validates.
  const cookieCheck = createMemo(() =>
    cookieText().trim() ? parseGoogleMessagesCookies(cookieText()) : null
  )

  // Active interactive challenge (code / 2FA password / pairing wait) + its
  // answer. A pairing wait has no answer: the form polls instead.
  const [challenge, setChallenge] = createSignal<Challenge | null>(null)
  const [answer, setAnswer] = createSignal("")
  const pairingWait = () => (isPairingWait(challenge()) ? challenge() : null)
  // Set when a poll round failed (rejected on the phone, expired). The toast
  // already said why; the form offers "Start over".
  const [pairingFailed, setPairingFailed] = createSignal(false)

  // Poll loop for pairing waits. A generation counter, not a timer handle:
  // any in-flight request from an older loop sees a stale generation and
  // drops its result, so switching flows / starting over / unmounting can't
  // race a late response into the form.
  let pollGeneration = 0
  const stopPolling = () => {
    pollGeneration++
  }
  onCleanup(stopPolling)

  const startPolling = (initial: Challenge) => {
    const generation = ++pollGeneration
    let current = initial
    const tick = async () => {
      if (generation !== pollGeneration) return
      const step = await props.onConnect(props.connector.id, {
        [current.field]: "1",
        _state: current.state,
      })
      if (generation !== pollGeneration) return
      if (step.kind === "challenge") {
        // Still waiting (the QR payload rotates; keep the newest), or the
        // provider moved on to a typed challenge the user answers instead.
        current = step.challenge
        setChallenge(current)
        if (isPairingWait(current)) {
          window.setTimeout(tick, PAIRING_POLL_INTERVAL_MS)
        }
        return
      }
      if (step.kind === "error") setPairingFailed(true)
      // "done" — the parent closes the form.
    }
    window.setTimeout(tick, PAIRING_POLL_INTERVAL_MS)
  }

  const startOver = () => {
    stopPolling()
    setChallenge(null)
    setAnswer("")
    setPairingFailed(false)
  }

  const switchMethod = (kind: ConnectorAuthKind) => {
    startOver()
    setMethod(kind)
  }

  const canSubmit = (): boolean => {
    const ch = challenge()
    if (ch) return !isPairingWait(ch) && answer().trim() !== ""
    switch (method()) {
      case "phone":
        return isLikelyE164(phone())
      case "cookies":
        return showCookiePaste() && !!cookieCheck()?.ok
      case "oauth":
      case "qr":
        // No fields — the provider's authorize page / the pairing wait
        // collects everything.
        return true
      default:
        return false
    }
  }

  const buildCreds = (): ConnectorCredentials | null => {
    const ch = challenge()
    if (ch) return { [ch.field]: answer().trim(), _state: ch.state }
    switch (method()) {
      case "phone":
        return { phone: phone() }
      case "cookies": {
        const cookies = cookieCheck()?.ok
        return cookies ? { cookies: JSON.stringify(cookies) } : null
      }
      case "qr":
        return { method: "qr", start: "1" }
      case "oauth":
        // The backend builds the authorize URL around this exact redirect URI;
        // the same URI must be registered in the provider's app config.
        return { redirectUri: connectorOAuthRedirectUri(props.connector.id) }
      default:
        return null
    }
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    const creds = buildCreds()
    if (!creds || !canSubmit()) return
    setSubmitting(true)
    let redirecting = false
    try {
      const step = await props.onConnect(props.connector.id, creds)
      if (step.kind === "challenge") {
        // An "oauth" challenge is a redirect, not an input: stash the encrypted
        // state for the callback screen, then leave for the authorize page.
        // Same-tab on purpose — popups are unreliable on mobile, and the
        // callback lands the user back on this tab's Connections view.
        if (step.challenge.kind === "oauth") {
          savePendingConnectorOAuth(props.connector.id, {
            state: step.challenge.state,
          })
          redirecting = true
          window.location.href = step.challenge.prompt
          return
        }
        setChallenge(step.challenge)
        setAnswer("")
        setPairingFailed(false)
        if (isPairingWait(step.challenge)) startPolling(step.challenge)
      }
      // "done" — parent closes the form; "error" — toast shown, stay for retry.
    } finally {
      // Keep the button disabled while the browser navigates to the authorize
      // page — re-enabling mid-redirect invites a double connect.
      if (!redirecting) setSubmitting(false)
    }
  }

  return (
    <form class="space-y-3 border-t pt-3" onSubmit={submit}>
      <Switch>
        {/* A device-pairing wait: show the QR / emoji and poll for the phone. */}
        <Match when={pairingWait()}>
          {(ch) => (
            <div class="space-y-3">
              <p class="text-xs text-muted-foreground">
                {pairingInstructions(props.connector, ch().kind)}
              </p>
              <div class="flex justify-center">
                <Show
                  when={ch().kind === "qr"}
                  fallback={
                    <span
                      role="img"
                      aria-label={`Pairing emoji: ${ch().prompt}`}
                      class="rounded-xl border bg-card px-6 py-4 text-6xl leading-none"
                    >
                      {ch().prompt}
                    </span>
                  }
                >
                  <QRCodeImage
                    value={ch().prompt}
                    label={`${props.connector.name} pairing QR code`}
                  />
                </Show>
              </div>
              <p
                class="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <Show
                  when={!pairingFailed()}
                  fallback={
                    <>
                      <AlertTriangle
                        class="h-3.5 w-3.5 text-destructive"
                        aria-hidden="true"
                      />
                      Pairing didn't finish. Start over to try again.
                    </>
                  }
                >
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Waiting for your phone…
                </Show>
              </p>
            </div>
          )}
        </Match>

        {/* A typed challenge overrides the initial fields. */}
        <Match when={challenge()}>
          {(ch) => (
            <Field label={ch().prompt}>
              <Input
                value={answer()}
                onInput={(e) => setAnswer(e.currentTarget.value)}
                type={ch().kind === "password" ? "password" : "text"}
                inputmode={ch().kind === "code" ? "numeric" : undefined}
                autocomplete="one-time-code"
                autofocus
                disabled={submitting()}
              />
            </Field>
          )}
        </Match>

        <Match when={method() === "phone"}>
          <Field label="Phone number">
            <PhoneInput onChange={setPhone} disabled={submitting()} />
          </Field>
          <p class="text-xs text-muted-foreground">
            Telegram will send a login code to this number. Ditto reads your
            chats server-side, so there's nothing to install.
          </p>
        </Match>

        {/* Google Account pairing: Ditto Desktop signs in to Google and starts
            the flow; the phone then shows an emoji to confirm. Pasting the
            Messages-for-web cookies by hand stays available behind a
            disclosure for anyone who can't run the desktop app. */}
        <Match when={method() === "cookies"}>
          <p class="text-xs text-muted-foreground">
            Google Account pairing signs in to Google on this computer and
            confirms an emoji on your phone. Ditto Desktop does the sign-in for
            you; the web app can't read that session itself.
          </p>
          <ol class="list-decimal space-y-1.5 pl-4 text-xs text-muted-foreground">
            <li>
              <a
                href={DITTO_DESKTOP_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2"
              >
                Get Ditto Desktop
                <ExternalLink class="h-3 w-3" aria-hidden="true" />
              </a>{" "}
              and sign in with your Ditto account.
            </li>
            <li>
              In Ditto Desktop, open Settings, Ditto Account, then choose
              Connect Google Messages and sign in with the same Google Account
              as your phone.
            </li>
            <li>
              Tap the matching emoji in Google Messages on your phone. The
              connection then shows up here.
            </li>
          </ol>
          <Button
            type="button"
            variant="link"
            size="sm"
            class="h-auto p-0 text-xs"
            aria-expanded={showCookiePaste()}
            aria-controls="google-messages-cookie-paste"
            onClick={() => setShowCookiePaste((open) => !open)}
            disabled={submitting()}
          >
            {showCookiePaste()
              ? "Hide the manual option"
              : "Can't use Ditto Desktop? Paste cookies instead"}
          </Button>
          <Show when={showCookiePaste()}>
            <div id="google-messages-cookie-paste" class="space-y-3">
              <ol class="list-decimal space-y-1.5 pl-4 text-xs text-muted-foreground">
                <li>
                  In a private browser window,{" "}
                  <a
                    href={GOOGLE_MESSAGES_SIGN_IN_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2"
                  >
                    open Messages for web
                    <ExternalLink class="h-3 w-3" aria-hidden="true" />
                  </a>{" "}
                  and sign in with the same Google Account as your phone.
                  Cookies from a normal Chrome profile can be device-bound and
                  stop working.
                </li>
                <li>
                  Copy that page's cookies: open your browser's developer tools,
                  go to Network, right-click any messages.google.com request and
                  choose <strong>Copy as cURL</strong>. A cookie-manager
                  extension's JSON export works too.
                </li>
                <li>
                  Paste it below. Ditto uses the cookies once to pair, then
                  keeps only an encrypted session.
                </li>
              </ol>
              <Field label="Cookies from messages.google.com">
                <Textarea
                  value={cookieText()}
                  onInput={(e) => setCookieText(e.currentTarget.value)}
                  rows={4}
                  placeholder={`curl 'https://messages.google.com/…' -H 'cookie: SID=…' — or {"SID": "…", …}`}
                  autocomplete="off"
                  spellcheck={false}
                  disabled={submitting()}
                  aria-invalid={!!cookieCheck()?.err}
                  aria-describedby="google-messages-cookie-status"
                />
              </Field>
              <p
                id="google-messages-cookie-status"
                class={cn(
                  "text-xs",
                  cookieCheck()?.err
                    ? "text-destructive"
                    : "text-emerald-600 dark:text-emerald-400"
                )}
                role="status"
                aria-live="polite"
              >
                <Switch>
                  <Match when={cookieCheck()?.err}>{(err) => err()}</Match>
                  <Match when={cookieCheck()?.ok}>
                    Google sign-in cookies found. Connect to get your pairing
                    emoji.
                  </Match>
                </Switch>
              </p>
            </div>
          </Show>
        </Match>

        <Match when={method() === "qr"}>
          <p class="text-xs text-muted-foreground">
            {qrIntro(props.connector)}
          </p>
        </Match>

        <Match when={method() === "oauth"}>
          <p class="text-xs text-muted-foreground">
            You'll be sent to {props.connector.name} to authorize read-only
            access, then brought straight back here.
          </p>
        </Match>
      </Switch>

      <div class="flex flex-wrap items-center justify-between gap-2">
        {/* Fallback flows, offered until one is underway. */}
        <div class="flex flex-wrap items-center gap-3">
          <Show when={!challenge()}>
            <For each={alternateMethods()}>
              {(kind) => (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  class="h-auto p-0 text-xs"
                  onClick={() => switchMethod(kind)}
                  disabled={submitting()}
                >
                  Use {AUTH_METHOD_LABELS[kind]} instead
                </Button>
              )}
            </For>
          </Show>
        </div>
        <div class="ml-auto flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={props.onCancel}
            disabled={submitting()}
          >
            <X class="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </Button>
          <Show
            when={!pairingWait()}
            fallback={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={startOver}
              >
                <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                Start over
              </Button>
            }
          >
            <Button
              type="submit"
              size="sm"
              disabled={!canSubmit() || submitting()}
            >
              <Show
                when={submitting()}
                fallback={
                  <>
                    <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                    {method() === "qr" && !challenge()
                      ? "Show QR code"
                      : "Connect"}
                  </>
                }
              >
                <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Connecting…
              </Show>
            </Button>
          </Show>
        </div>
      </div>
    </form>
  )
}

const Field: Component<{ label: string; children: JSX.Element }> = (props) => (
  <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
    {props.label}
    {props.children}
  </label>
)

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
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [enabled, setEnabled] = createSignal(false)
  const [resolved, setResolved] = createSignal(false)
  let featureScope = user()?.uid ?? ""
  createEffect(() => {
    void features.dataUpdatedAt
    const uid = user()?.uid ?? ""
    const error = features.error
    if (
      uid !== featureScope ||
      !uid ||
      hasErrorStatus(error, 401) ||
      hasErrorStatus(error, 403)
    ) {
      featureScope = uid
      setEnabled(false)
      setResolved(false)
      if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        return
    }
    const data = queryClient.getQueryData<{
      features: Record<string, boolean>
    }>(["features", uid])
    if (data !== undefined) {
      setEnabled(data.features[FLAG_CHAT_CONNECTORS] === true)
      setResolved(true)
    }
  })
  const allowedUID = () => (resolved() && enabled() ? user()?.uid : undefined)

  return (
    <Show
      when={allowedUID()}
      keyed
      fallback={
        <div class="space-y-4 p-4 sm:p-6">
          <p class="text-sm text-muted-foreground">
            Connections aren't enabled for your account yet.
          </p>
        </div>
      }
    >
      {(_uid) => <ConnectionsTabPanel />}
    </Show>
  )
}
