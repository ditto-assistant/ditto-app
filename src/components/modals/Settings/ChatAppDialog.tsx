import {
  AlertTriangle,
  Coins,
  ExternalLink,
  Loader2,
  MessageSquareDashed,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
  useContext,
} from "solid-js"
import QRCode from "qrcode"
import {
  type Challenge,
  type Connection,
  type Connector,
  type ConnectorAuthKind,
  connectorAuthMethods,
  type ConnectorCredentials,
} from "@/api/connectors"
import { AccountReach, HistoryReach } from "@/components/apps/ConnectionReach"
import GroupMeAccountDialog from "@/components/apps/GroupMeAccountDialog"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { DrawerDialogContext } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { isLikelyE164, PhoneInput } from "@/components/ui/phone-input"
import { Textarea } from "@/components/ui/textarea"
import { formatDollarBalance } from "@/lib/billingFormat"
import { msg, T, useT } from "@/i18n"
import { connectorOAuthRedirectUri } from "@/lib/connectorOAuth"
import type { DisconnectOptions } from "./useChatApps"
import { DiscordBotPanel, SlackBotPanel } from "./AppsTabContent"
import SlackHistoryImport from "./SlackHistoryImport"
import {
  SettingsAppDialog,
  SettingsAppSection,
  type SettingsAppStatus,
  SettingsAppStatusPill,
} from "./SettingsAppShell"
import { formatRelative } from "./passport/formatters"
import type { JSX } from "@solidjs/web"

/** Which chat app hosts a Ditto bot you can talk to from inside it. */
export type BotKind = "slack" | "discord"

/**
 * One chat app as this tab presents it: a single card for a service, merging
 * its two independent halves.
 *
 * The backend models them separately (a connector/connection for history sync,
 * a bot install for /ditto), and the old tab showed them as separate cards, so
 * Slack could read as connected in one place and not in another. Merging them
 * into one entry is what lets the list answer "is this app connected?" with one
 * status, and the dialog explain the two halves under their own headings.
 */
export interface ChatApp {
  id: string
  name: string
  logoKey: string
  description: string
  /** Catalog entry for history sync. Absent when only the bot exists. */
  connector?: Connector
  /** The live sync connection, if the user has set one up. */
  connection?: Connection
  /** The bot half, when this app hosts one and its flag is on. */
  bot: BotKind | null
  botInstalls: number
  /** True once either half is live. */
  connected: boolean
  /** A live half that needs the user (expired session, sync error). */
  needsAttention: boolean
  comingSoon: boolean
}

export type ConnectStep =
  | { kind: "challenge"; challenge: Challenge }
  | { kind: "done" }
  | { kind: "error"; error?: Error }
  | { kind: "oauth-opened" }

/**
 * One app's settings: history sync on top, the in-app /ditto bot underneath.
 *
 * The split is the point. Connecting an app and talking to Ditto inside it are
 * different jobs with different controls, and flattening them into one card is
 * what made the old tab unreadable.
 */
/** One word for a chat app's combined bot + sync state. */
export function chatAppStatus(app: ChatApp): SettingsAppStatus {
  if (app.needsAttention || app.connection?.needsReconnect) return "attention"
  if (app.connection?.status === "pending") return "pending"
  if (app.connected) return "connected"
  if (app.comingSoon) return "coming-soon"
  return "available"
}

/**
 * The chat app bonus offer, shown before the first connection. The catalog
 * only carries an amount while this account can still earn it: never for a
 * provider it has connected before (a reconnect earns nothing) or an app it
 * was already rewarded for.
 */
export const ConnectionBonusOffer: Component<{ app: ChatApp }> = (props) => {
  const t = useT()
  const amount = () => props.app.connector?.connectionBonus ?? 0
  return (
    <Show when={amount() > 0}>
      <p
        class="mb-3 flex items-start gap-2 rounded-lg border border-border bg-muted/25 p-3 text-sm"
        data-testid="chat-app-connection-bonus"
      >
        <Coins class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {t(
            msg(
              "Earn {{amount}} free credits when you connect {{name}} for the first time."
            ),
            { amount: formatDollarBalance(amount()), name: props.app.name }
          )}
        </span>
      </p>
    </Show>
  )
}

type QRConnector = Pick<Connector, "id" | "name">

export function connectorQRAlt(connector: QRConnector): string {
  if (connector.id === "whatsapp") return "WhatsApp linked-device QR code"
  if (connector.id === "googlemessages") {
    return "Google Messages device-pairing QR code"
  }
  return `${connector.name} device-pairing QR code`
}

export function connectorQRInstructions(connector: QRConnector): string {
  if (connector.id === "whatsapp") {
    return "In WhatsApp, open Linked devices, choose Link a device, and scan this code."
  }
  if (connector.id === "googlemessages") {
    return "On your Android phone, open Google Messages, tap your profile picture, choose Device pairing, then QR code scanner and scan this code."
  }
  return `Open ${connector.name} on your primary phone and scan this code from its device-pairing screen.`
}

export function connectorQRIntro(connector: QRConnector): string {
  if (connector.id === "googlemessages") {
    return "Ditto will link as a Google Messages web device. Your Android phone must remain online. QR pairing may not be available for every account or region."
  }
  return "Ditto will create a linked device. Your primary phone stays in control and must remain active."
}

export function devicePairingNeedsRestart(error?: Error): boolean {
  if (!error) return false
  return /(?:session|qr code|pairing) expired|different backend instance/i.test(
    error.message
  )
}

const DITTO_DESKTOP_DOWNLOAD_URL = "https://heyditto.ai/downloads"

function desktopGoogleMessagesBridge() {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.googleMessages
}

const TelegramPanel = lazy(() => import("./TelegramPanel"))
function TelegramSection() {
  const [expanded, setExpanded] = createSignal(false)
  return (
    <Show
      when={expanded()}
      fallback={
        <Button variant="outline" onClick={() => setExpanded(true)}>
          <T>Set up or manage bots</T>
        </Button>
      }
    >
      <Loading fallback={<T>Loading bots…</T>}>
        <TelegramPanel />
      </Loading>
    </Show>
  )
}

export const ChatAppDialog: Component<{
  app: ChatApp | null
  /** Open at one section of the app's bot panel ("own-bot" for Discord). */
  section?: "own-bot"
  paidPlanRequired?: boolean
  billingChecking?: boolean
  billingError?: boolean
  onRetryBilling?: () => void
  onRefresh: () => void
  onOpenChange: (open: boolean) => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ) => Promise<ConnectStep>
  onDisconnect: (conn: Connection, options: DisconnectOptions) => void
}> = (props) => {
  const billingAvailable = () =>
    !props.paidPlanRequired && !props.billingChecking && !props.billingError
  const openConnectionID = createMemo(() => props.app?.connection?.id ?? null)

  createEffect(openConnectionID, (connectionID) => {
    if (!connectionID) return
    const refreshIfVisible = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      )
        return
      props.onRefresh()
    }
    props.onRefresh()
    const timer = window.setInterval(
      refreshIfVisible,
      CONNECTION_DIAGNOSTICS_REFRESH_MS
    )
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") props.onRefresh()
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange)
    }
    return () => {
      window.clearInterval(timer)
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange)
      }
    }
  })

  return (
    <>
      <Show
        when={props.app && props.app.id !== "groupme" ? props.app : undefined}
      >
        {(app) => (
          <SettingsAppDialog
            open={!!props.app}
            onOpenChange={props.onOpenChange}
            icon={
              <ConnectorLogo
                avatar
                logoKey={app().logoKey}
                provider={app().id}
                size={22}
              />
            }
            name={app().name}
            description={app().description}
            status={chatAppStatus(app())}
            showStatus={app().id !== "groupme"}
          >
            <Show when={props.billingChecking}>
              <p role="status" class="p-3 text-sm">
                <T>Checking plan access…</T>
              </p>
            </Show>
            <Show when={props.billingError}>
              <div role="alert" class="p-3 text-sm">
                <p>
                  <T>Could not check plan access. Please try again.</T>
                </p>
                <Button
                  variant="outline"
                  class="mt-2"
                  onClick={() => props.onRetryBilling?.()}
                >
                  <T>Retry plan access</T>
                </Button>
              </div>
            </Show>
            <Show
              when={
                props.paidPlanRequired &&
                !props.billingChecking &&
                !props.billingError
              }
            >
              <p role="status" class="p-3 text-sm">
                <T>
                  This connection is unavailable for this account. Try your
                  personal account or check with your workspace owner.
                </T>
              </p>
            </Show>
            <SettingsAppSection
              title={
                <span class="flex items-center gap-2">
                  <T>Chat history</T>
                  <Show when={app().id === "groupme"}>
                    <SettingsAppStatusPill status={chatAppStatus(app())} />
                  </Show>
                </span>
              }
              description={
                <T>
                  Bring this app's history into Ditto's memory. Updates happen
                  automatically while the connection is active.
                </T>
              }
            >
              <AccountReach class="mb-3 text-xs" />
              <Show when={app().connector || app().connection}>
                <HistoryReach app={app().name} class="mb-3 text-xs" />
              </Show>
              <Show when={billingAvailable() && !app().connection}>
                <ConnectionBonusOffer app={app()} />
              </Show>
              <Show when={billingAvailable() || app().connection}>
                <ConnectPanel
                  app={app()}
                  canReconnect={billingAvailable()}
                  onRefresh={props.onRefresh}
                  onCancel={() => props.onOpenChange(false)}
                  onConnect={props.onConnect}
                  onDisconnect={props.onDisconnect}
                />
              </Show>
            </SettingsAppSection>

            <Show when={app().id !== "groupme"}>
              <SettingsAppSection
                title={
                  app().id === "telegram" ? (
                    <T>Your Telegram bots</T>
                  ) : (
                    <>/ditto in {app().name}</>
                  )
                }
                description={
                  app().id === "telegram" ? (
                    <T>
                      Manage BotFather bots separately from your personal
                      account.
                    </T>
                  ) : app().bot === "slack" ? (
                    <T>
                      Talk to Ditto from inside the app. In direct messages it
                      uses your memories, in channels the shared Spaces set for
                      the workspace that you have access to. It answers only
                      when you address it.
                    </T>
                  ) : app().bot === "discord" ? (
                    <T>
                      Talk to Ditto from inside the app. It answers from shared
                      Spaces you have access to, and only when you address it.
                    </T>
                  ) : undefined
                }
              >
                <Show
                  when={
                    billingAvailable() ||
                    app().bot === null ||
                    app().botInstalls > 0
                  }
                  fallback={
                    <p class="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                      <Show
                        when={!props.billingChecking && !props.billingError}
                        fallback={
                          <Show
                            when={props.billingError}
                            fallback={<T>Checking plan access…</T>}
                          >
                            <T>
                              Could not check plan access. Please try again.
                            </T>
                          </Show>
                        }
                      >
                        <T>The Ditto bot is unavailable for this account.</T>
                      </Show>
                    </p>
                  }
                >
                  <Switch
                    fallback={
                      <p class="flex items-start gap-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                        <MessageSquareDashed
                          class="mt-0.5 h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <T>Ditto doesn't have a bot for this app yet.</T>
                      </p>
                    }
                  >
                    <Match when={app().id === "telegram"}>
                      <TelegramSection />
                    </Match>
                    <Match when={app().bot === "slack"}>
                      <SlackBotPanel
                        paidPlanRequired={props.paidPlanRequired}
                        billingChecking={
                          props.billingChecking || props.billingError
                        }
                      />
                    </Match>
                    <Match when={app().bot === "discord"}>
                      <DiscordBotPanel
                        ownBot={props.section === "own-bot"}
                        paidPlanRequired={props.paidPlanRequired}
                        billingChecking={
                          props.billingChecking || props.billingError
                        }
                      />
                    </Match>
                  </Switch>
                </Show>
              </SettingsAppSection>
            </Show>
          </SettingsAppDialog>
        )}
      </Show>
      <Show when={props.app?.id === "groupme"}>
        <GroupMeAccountDialog
          historyActive={
            props.app?.connection?.status === "active" &&
            !props.app.connection.needsReconnect
          }
          onClose={() => {
            props.onRefresh()
            props.onOpenChange(false)
          }}
        />
      </Show>
    </>
  )
}

/** Refresh the existing history connection through the same OAuth callback. */
const ReconnectSlack: Component<{
  onConnect: (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ) => Promise<ConnectStep>
}> = (props) => {
  const [pending, setPending] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  let controller: AbortController | undefined
  onCleanup(() => controller?.abort())
  const reconnect = async () => {
    if (pending()) return
    setPending(true)
    setFailed(false)
    controller = new AbortController()
    try {
      await props.onConnect(
        "slack",
        { redirectUri: connectorOAuthRedirectUri("slack") },
        controller.signal
      )
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <div class="space-y-1">
      <Button
        size="sm"
        variant="outline"
        disabled={pending()}
        aria-busy={pending() ? "true" : "false"}
        onClick={() => void reconnect()}
      >
        <RefreshCw
          class={pending() ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
          aria-hidden="true"
        />
        <T>Reconnect Slack</T>
      </Button>
      <Show when={failed()}>
        <p role="alert" class="text-xs text-destructive">
          <T>Couldn't reconnect Slack. Try again.</T>
        </p>
      </Show>
    </div>
  )
}

/**
 * Apps whose revoked session is reauthorized by running their own connect
 * form again over the existing connection: a new login code for Telegram, a
 * new linked-device QR for WhatsApp. The backend keeps the row and its history
 * and swaps in the new credentials. Slack reauthorizes through its own OAuth
 * button instead.
 */
const reauthorizesInPlace = (appId: string): boolean =>
  appId === "telegram" || appId === "whatsapp" || appId === "googlemessages"

/** The history half: connect once, then updates continue automatically. */
const ConnectPanel: Component<{
  app: ChatApp
  canReconnect: boolean
  onRefresh: () => void
  onCancel: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ) => Promise<ConnectStep>
  onDisconnect: (conn: Connection, options: DisconnectOptions) => void
}> = (props) => {
  const [reconnecting, setReconnecting] = createSignal(false)
  const t = useT()
  // The confirmation is raised by a hook that lives outside this drawer, so it
  // cannot see the drawer itself. Say so here, or the question queues BEHIND
  // the drawer and only appears once the drawer is closed.
  const drawer = useContext(DrawerDialogContext)
  createEffect(
    () => props.app.connection?.needsReconnect,
    (needsReconnect) => {
      if (!needsReconnect) setReconnecting(false)
    }
  )
  return (
    <Switch
      fallback={
        <p class="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          <T>History sync isn't available for this app yet.</T>
        </p>
      }
    >
      {/* Reauthorize in place without disconnecting or deleting history. */}
      <Match when={props.app.connection}>
        {(conn) => (
          <div class="space-y-3">
            <ConnectionDiagnostics connection={conn()} />
            <Show when={conn().needsReconnect || conn().lastError}>
              <p
                class="flex items-start gap-1.5 text-xs"
                style={{ color: "var(--app-danger, var(--destructive))" }}
                role="alert"
              >
                <AlertTriangle
                  class="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <Show when={conn().needsReconnect} fallback={conn().lastError}>
                  {t(
                    msg(
                      "Reconnect {{name}} to resume updates. Your imported history is kept."
                    ),
                    { name: props.app.name }
                  )}
                </Show>
              </p>
            </Show>
            <Show
              when={
                props.app.id === "slack" &&
                props.canReconnect &&
                conn().status === "active"
              }
            >
              <SlackHistoryImport
                connection={conn()}
                onRefresh={props.onRefresh}
              />
            </Show>
            <div class="flex flex-wrap justify-end gap-2">
              <Show when={props.app.id === "slack" && props.canReconnect}>
                <ReconnectSlack onConnect={props.onConnect} />
              </Show>
              <Show
                when={
                  reauthorizesInPlace(props.app.id) &&
                  conn().needsReconnect &&
                  props.app.connector &&
                  props.canReconnect &&
                  !reconnecting()
                }
              >
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReconnecting(true)}
                >
                  <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                  <Switch fallback={<T>Reconnect Telegram</T>}>
                    <Match when={props.app.id === "whatsapp"}>
                      <T>Reconnect WhatsApp</T>
                    </Match>
                    <Match when={props.app.id === "googlemessages"}>
                      <T>Reconnect Google Messages</T>
                    </Match>
                  </Switch>
                </Button>
              </Show>
              <Button
                size="sm"
                variant="ghost"
                class="text-muted-foreground hover:text-destructive"
                onClick={() =>
                  props.onDisconnect(conn(), {
                    drawerPriority: drawer?.active() ?? false,
                  })
                }
              >
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                <T>Disconnect</T>
              </Button>
            </div>
            <Show
              when={reconnecting() && props.canReconnect && props.app.connector}
            >
              {(connector) => (
                <ConnectForm
                  connector={connector()}
                  onCancel={() => setReconnecting(false)}
                  onConnect={props.onConnect}
                />
              )}
            </Show>
          </div>
        )}
      </Match>

      {/* Scaffolded server-side, no live client yet. */}
      <Match when={props.app.connector && props.app.comingSoon}>
        <div class="flex items-center justify-between gap-2">
          <Show when={props.app.connector?.setupUrl}>
            {(url) => (
              <a
                href={url()}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <T>Setup guide</T>
                <ExternalLink class="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </Show>
          <Button size="sm" variant="secondary" disabled class="ml-auto">
            <T>Coming soon</T>
          </Button>
        </div>
      </Match>

      <Match when={props.app.connector}>
        {(connector) => (
          <ConnectForm
            connector={connector()}
            onCancel={props.onCancel}
            onConnect={props.onConnect}
          />
        )}
      </Match>
    </Switch>
  )
}

const ConnectionDiagnostics: Component<{ connection: Connection }> = (
  props
) => {
  const connectionLabel = (): JSX.Element => {
    switch (props.connection.status) {
      case "error":
        if (props.connection.needsReconnect) return <T>Reconnect required</T>
        return <T>Needs attention</T>
      case "pending":
        return <T>Connecting</T>
      case "disconnected":
        return <T>Disconnected</T>
      default:
        return <T>Connected</T>
    }
  }

  return (
    <dl class="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border bg-muted/20 p-3">
      <div class="min-w-0">
        <dt class="text-[11px] font-medium text-muted-foreground">
          <T>Connection</T>
        </dt>
        <dd class="truncate text-sm text-foreground">{connectionLabel()}</dd>
      </div>
      <div class="min-w-0">
        <dt class="text-[11px] font-medium text-muted-foreground">
          <T>Updates</T>
        </dt>
        <dd
          class="truncate text-sm text-foreground"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <Show
            when={!props.connection.needsReconnect}
            fallback={<T>Paused</T>}
          >
            <Show
              fallback={<T>Automatic</T>}
              when={props.connection.isCatchingUp}
            >
              <T>Catching up</T>
            </Show>
          </Show>
        </dd>
      </div>
      <Show when={props.connection.lastCheckedAt}>
        {(date) => (
          <div class="min-w-0">
            <dt class="text-[11px] font-medium text-muted-foreground">
              <T>Last update check</T>
            </dt>
            <dd class="truncate text-sm text-foreground">
              {formatRelative(date())}
            </dd>
          </div>
        )}
      </Show>
      <Show when={props.connection.lastSyncedAt}>
        {(date) => (
          <div class="min-w-0">
            <dt class="text-[11px] font-medium text-muted-foreground">
              <T>Last import with messages</T>
            </dt>
            <dd class="truncate text-sm text-foreground">
              {formatRelative(date())}
            </dd>
          </div>
        )}
      </Show>
      <div class="min-w-0">
        <dt class="text-[11px] font-medium text-muted-foreground">
          <T>Messages imported</T>
        </dt>
        <dd class="truncate text-sm text-foreground">
          {props.connection.messageCount.toLocaleString()}
        </dd>
      </div>
    </dl>
  )
}

export const CONNECTION_DIAGNOSTICS_REFRESH_MS = 5_000

/**
 * Credential form, shaped by the connector's authKind. Drives the (possibly
 * interactive) connect flow: it starts with the provider's initial input
 * (phone), then follows any challenge rounds (e.g. Telegram's login code, then
 * 2FA password) until connected.
 */
export const ConnectForm: Component<{
  connector: Connector
  onCancel: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ) => Promise<ConnectStep>
}> = (props) => {
  const [submitting, setSubmitting] = createSignal(false)
  const [polling, setPolling] = createSignal(false)
  const [deviceFailed, setDeviceFailed] = createSignal(false)
  const [deviceNeedsRestart, setDeviceNeedsRestart] = createSignal(false)
  const [qrFailed, setQrFailed] = createSignal(false)
  const [phone, setPhone] = createSignal("") // E.164 from PhoneInput
  const [cookies, setCookies] = createSignal("")
  const [qrDataUrl, setQrDataUrl] = createSignal("")
  const [selectedMethod, setSelectedMethod] =
    createSignal<ConnectorAuthKind | null>(null)
  const [googleSignInStatus, setGoogleSignInStatus] = createSignal<
    "idle" | "signing-in" | "timeout" | "failed" | "connect-failed"
  >("idle")

  // Active interactive challenge (code / 2FA password) plus its answer.
  const [challenge, setChallenge] = createSignal<Challenge | null>(null)
  const [answer, setAnswer] = createSignal("")
  const [selectedAnswers, setSelectedAnswers] = createSignal<string[]>([])
  const [choicesUnavailable, setChoicesUnavailable] = createSignal(false)

  let pollTimer: number | undefined
  let pollAbort: AbortController | undefined
  let pollGeneration = 0
  let qrGeneration = 0
  let signInGeneration = 0

  const hasDesktopGoogleSignIn = (): boolean =>
    props.connector.id === "googlemessages" &&
    typeof desktopGoogleMessagesBridge()?.signIn === "function"

  const availableMethods = createMemo<ConnectorAuthKind[]>(() => {
    const methods = connectorAuthMethods(props.connector)
    if (hasDesktopGoogleSignIn()) {
      // On Ditto Desktop, Google Account sign-in leads and legacy QR stays a
      // secondary fallback.
      return ["cookies", ...methods.filter((kind) => kind !== "cookies")]
    }
    return methods
  })

  const activeMethod = (): ConnectorAuthKind => {
    const picked = selectedMethod()
    if (picked && availableMethods().includes(picked)) return picked
    return availableMethods()[0] ?? props.connector.authKind
  }

  const alternateMethods = createMemo<ConnectorAuthKind[]>(() =>
    availableMethods().filter((kind) => kind !== activeMethod())
  )

  const usesDesktopGoogleSignIn = (): boolean =>
    hasDesktopGoogleSignIn() && activeMethod() === "cookies"

  const isWebGoogleAccountInfo = (): boolean =>
    props.connector.id === "googlemessages" &&
    !hasDesktopGoogleSignIn() &&
    activeMethod() === "cookies" &&
    props.connector.authKind !== "cookies"

  const cancelDesktopGoogleSignIn = () => {
    signInGeneration += 1
    if (googleSignInStatus() === "signing-in") {
      void desktopGoogleMessagesBridge()?.cancelSignIn()
    }
    setGoogleSignInStatus("idle")
  }

  const deviceChallenge = (): Challenge | null => {
    const current = challenge()
    return current && (current.kind === "qr" || current.kind === "emoji")
      ? current
      : null
  }

  const manualChallenge = (): Challenge | null => {
    const current = challenge()
    return current && current.kind !== "qr" && current.kind !== "emoji"
      ? current
      : null
  }

  const cookiesAreValid = (): boolean => {
    const value = cookies().trim()
    if (!value) return false
    try {
      const parsed: unknown = JSON.parse(value)
      return typeof parsed === "object" && parsed !== null
    } catch {
      return false
    }
  }

  const stopDevicePolling = () => {
    pollGeneration += 1
    if (pollTimer !== undefined) window.clearTimeout(pollTimer)
    pollAbort?.abort()
    pollAbort = undefined
    pollTimer = undefined
    setPolling(false)
  }

  function acceptStep(step: ConnectStep) {
    if (step.kind === "challenge") {
      // An "oauth" challenge is a redirect, not an input: the parent stashes
      // the encrypted state and navigates, so this form just stays disabled.
      if (step.challenge.kind === "oauth") return
      if (
        step.challenge.kind === "select" &&
        (!step.challenge.options?.length ||
          step.challenge.options.some((option) => option.id.includes(",")))
      ) {
        setChallenge(null)
        setChoicesUnavailable(true)
        return
      }
      setChoicesUnavailable(false)
      setChallenge(step.challenge)
      setAnswer("")
      setSelectedAnswers([])
      setDeviceFailed(false)
      setDeviceNeedsRestart(false)
      if (step.challenge.kind === "qr" || step.challenge.kind === "emoji") {
        scheduleDevicePoll(step.challenge)
      }
      return
    }
    if (step.kind === "done") stopDevicePolling()
  }

  function scheduleDevicePoll(current: Challenge) {
    stopDevicePolling()
    const generation = pollGeneration
    pollTimer = window.setTimeout(() => {
      void (async () => {
        if (generation !== pollGeneration) return
        setPolling(true)
        const controller = new AbortController()
        pollAbort = controller
        const step = await props.onConnect(
          props.connector.id,
          {
            [current.field]: "1",
            _state: current.state,
          },
          controller.signal
        )
        if (generation !== pollGeneration) return
        pollAbort = undefined
        setPolling(false)
        if (step.kind === "error") {
          setDeviceFailed(true)
          setDeviceNeedsRestart(devicePairingNeedsRestart(step.error))
          return
        }
        acceptStep(step)
      })()
    }, 1800)
  }

  createEffect(
    () => {
      const current = deviceChallenge()
      return current?.kind === "qr" ? current.prompt : ""
    },
    (payload) => {
      const generation = ++qrGeneration
      setQrDataUrl("")
      setQrFailed(false)
      if (!payload) return
      void QRCode.toDataURL(payload, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 240,
      })
        .then((url) => {
          if (generation === qrGeneration) setQrDataUrl(url)
        })
        .catch(() => {
          if (generation === qrGeneration) setQrFailed(true)
        })
    }
  )

  onCleanup(() => {
    stopDevicePolling()
    cancelDesktopGoogleSignIn()
    qrGeneration += 1
  })

  const canSubmit = (): boolean => {
    const challenge = manualChallenge()
    if (challenge?.kind === "select" && challenge.multiSelect)
      return selectedAnswers().length > 0
    if (challenge) return answer().trim() !== ""
    switch (activeMethod()) {
      case "phone":
        return isLikelyE164(phone())
      case "oauth":
        // No fields: the provider's authorize page collects everything.
        return true
      case "account":
        return true
      case "qr":
        // The first round asks the backend to open a linked-device session.
        return true
      case "cookies":
        if (usesDesktopGoogleSignIn()) return true
        if (isWebGoogleAccountInfo()) return false
        return cookiesAreValid()
      default:
        return false
    }
  }

  const buildCreds = (): ConnectorCredentials | null => {
    const ch = manualChallenge()
    if (ch)
      return {
        [ch.field]:
          ch.kind === "select" && ch.multiSelect
            ? selectedAnswers().join(",")
            : answer().trim(),
        _state: ch.state,
      }
    switch (activeMethod()) {
      case "phone":
        return { phone: phone() }
      case "oauth":
        // The backend builds the authorize URL around this exact redirect URI;
        // the same URI must be registered in the provider's app config.
        return { redirectUri: connectorOAuthRedirectUri(props.connector.id) }
      case "qr":
        return { start: "1" }
      case "account":
        return { start: "1" }
      case "cookies":
        return { cookies: cookies().trim() }
      default:
        return null
    }
  }

  const startDesktopGoogleSignIn = async () => {
    const bridge = desktopGoogleMessagesBridge()
    if (!bridge) return
    stopDevicePolling()
    const generation = ++signInGeneration
    setChallenge(null)
    setDeviceFailed(false)
    setDeviceNeedsRestart(false)
    setGoogleSignInStatus("signing-in")
    setSubmitting(true)
    try {
      let outcome: Awaited<ReturnType<typeof bridge.signIn>>
      try {
        outcome = await bridge.signIn()
      } catch {
        if (generation === signInGeneration) setGoogleSignInStatus("failed")
        return
      }
      if (generation !== signInGeneration) return
      if (!outcome.ok) {
        setGoogleSignInStatus(
          outcome.code === "timeout" || outcome.code === "failed"
            ? outcome.code
            : "idle"
        )
        return
      }
      setGoogleSignInStatus("idle")
      try {
        const step = await props.onConnect(props.connector.id, {
          method: "google",
          cookies: JSON.stringify(outcome.cookies),
        })
        if (generation !== signInGeneration) return
        if (step.kind === "error") {
          setGoogleSignInStatus("connect-failed")
          return
        }
        acceptStep(step)
      } catch {
        if (generation === signInGeneration)
          setGoogleSignInStatus("connect-failed")
      }
    } finally {
      if (generation === signInGeneration) setSubmitting(false)
    }
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    if (!manualChallenge() && usesDesktopGoogleSignIn()) {
      await startDesktopGoogleSignIn()
      return
    }
    const creds = buildCreds()
    if (!creds || !canSubmit()) return
    stopDevicePolling()
    setSubmitting(true)
    let redirecting = false
    try {
      const step = await props.onConnect(props.connector.id, creds)
      if (step.kind === "challenge" && step.challenge.kind === "oauth") {
        redirecting = true
        return
      }
      acceptStep(step)
      // After a native browser handoff, keep the form available for a retry.
    } finally {
      // Keep the button disabled while the browser navigates to the authorize
      // page; re-enabling mid-redirect invites a double connect.
      if (!redirecting) setSubmitting(false)
    }
  }

  const switchMethod = (kind: ConnectorAuthKind) => {
    stopDevicePolling()
    cancelDesktopGoogleSignIn()
    setChallenge(null)
    setDeviceFailed(false)
    setDeviceNeedsRestart(false)
    setSelectedMethod(kind)
  }

  const restartDevicePairing = async () => {
    stopDevicePolling()
    setDeviceFailed(false)
    setDeviceNeedsRestart(false)
    if (usesDesktopGoogleSignIn()) {
      setChallenge(null)
      await startDesktopGoogleSignIn()
      return
    }
    if (activeMethod() !== "qr") return
    setSubmitting(true)
    try {
      const step = await props.onConnect(props.connector.id, {
        start: "1",
      })
      if (step.kind === "error") {
        setDeviceFailed(true)
        setDeviceNeedsRestart(true)
        return
      }
      acceptStep(step)
    } catch {
      setDeviceFailed(true)
      setDeviceNeedsRestart(true)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form class="space-y-3" onSubmit={submit}>
      <Show when={choicesUnavailable()}>
        <p role="alert" class="text-sm text-muted-foreground">
          <T>Choices could not be loaded. Try connecting again.</T>
        </p>
      </Show>
      <Switch>
        {/* An interactive challenge overrides the initial fields. */}
        <Match when={manualChallenge()}>
          {(ch) => (
            <Field label={ch().prompt}>
              <Show
                when={ch().kind === "select"}
                fallback={
                  <Input
                    value={answer()}
                    onInput={(e) => setAnswer(e.currentTarget.value)}
                    type={ch().kind === "password" ? "password" : "text"}
                    inputmode={ch().kind === "code" ? "numeric" : undefined}
                    autocomplete="one-time-code"
                    autofocus
                    disabled={submitting()}
                  />
                }
              >
                <select
                  multiple={ch().multiSelect}
                  value={ch().multiSelect ? undefined : answer()}
                  onChange={(event) => {
                    if (ch().multiSelect)
                      setSelectedAnswers(
                        Array.from(
                          event.currentTarget.selectedOptions,
                          (option) => option.value
                        )
                      )
                    else setAnswer(event.currentTarget.value)
                  }}
                  disabled={submitting()}
                  autofocus
                  class="min-h-11 w-full rounded-md border bg-background px-3 text-sm text-foreground"
                >
                  <Show when={!ch().multiSelect}>
                    <option value="" disabled>
                      Choose an account
                    </option>
                  </Show>
                  <For each={ch().options}>
                    {(option) => (
                      <option
                        value={option.id}
                        selected={
                          ch().multiSelect
                            ? selectedAnswers().includes(option.id)
                            : undefined
                        }
                      >
                        {option.label}
                      </option>
                    )}
                  </For>
                </select>
              </Show>
            </Field>
          )}
        </Match>

        <Match when={deviceChallenge()}>
          {(current) => (
            <div class="space-y-3 text-center">
              <Show
                when={current().kind === "qr"}
                fallback={
                  <div
                    class="mx-auto flex h-28 w-28 items-center justify-center rounded-2xl border bg-background text-6xl"
                    role="img"
                    aria-label={`Pairing emoji ${current().prompt}`}
                  >
                    {current().prompt}
                  </div>
                }
              >
                <Show
                  when={qrDataUrl()}
                  fallback={
                    <div class="mx-auto flex h-60 w-60 items-center justify-center rounded-xl border bg-white">
                      <Show
                        when={qrFailed()}
                        fallback={
                          <Loader2
                            class="h-6 w-6 animate-spin text-black"
                            aria-label="Generating QR code"
                          />
                        }
                      >
                        <p
                          class="max-w-44 text-sm text-destructive"
                          role="alert"
                        >
                          <T>
                            Couldn't generate the QR code. Cancel and try again.
                          </T>
                        </p>
                      </Show>
                    </div>
                  }
                >
                  {(url) => (
                    <img
                      src={url()}
                      alt={connectorQRAlt(props.connector)}
                      class="mx-auto h-60 w-60 rounded-xl border bg-white p-2"
                    />
                  )}
                </Show>
              </Show>
              <p class="text-xs text-muted-foreground">
                <Show
                  when={current().kind === "qr"}
                  fallback={
                    <T>
                      Confirm that this emoji matches the one shown in Google
                      Messages on your Android phone.
                    </T>
                  }
                >
                  {connectorQRInstructions(props.connector)}
                </Show>
              </p>
              <p
                class="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <Show when={polling()}>
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                </Show>
                <Show
                  when={deviceFailed()}
                  fallback={<T>Waiting for your phone...</T>}
                >
                  <T>Pairing check failed. Try again.</T>
                </Show>
              </p>
            </div>
          )}
        </Match>

        <Match when={!challenge() && activeMethod() === "phone"}>
          <Field label="Phone number">
            <PhoneInput onChange={setPhone} disabled={submitting()} />
          </Field>
          <p class="text-xs text-muted-foreground">
            <T>
              We'll send a login code to this number. Ditto reads your chats
              server-side, so there's nothing to install.
            </T>
          </p>
        </Match>

        <Match when={!challenge() && activeMethod() === "oauth"}>
          <p class="text-xs text-muted-foreground">
            <Show
              when={props.connector.id === "slack"}
              fallback={
                <T>You'll authorize read-only access, then land back here.</T>
              }
            >
              <T>
                Ditto can read your Slack conversations and files, send messages
                and upload files as you, and manage conversations. Review the
                requested permissions in Slack before connecting.
              </T>
            </Show>
          </p>
        </Match>

        <Match when={!challenge() && activeMethod() === "account"}>
          <p class="text-xs text-muted-foreground">
            {props.connector.setupSummary}
          </p>
        </Match>

        <Match when={!challenge() && activeMethod() === "qr"}>
          <p class="text-xs text-muted-foreground">
            {connectorQRIntro(props.connector)}
          </p>
        </Match>

        <Match when={!challenge() && usesDesktopGoogleSignIn()}>
          <div class="space-y-2">
            <p class="text-xs text-muted-foreground">
              <T>
                Sign in with the same Google Account you use in Google Messages
                on your Android phone, then tap the matching pairing emoji on
                your phone. Your SMS and RCS conversations sync automatically.
              </T>
            </p>
            <Show when={googleSignInStatus() === "signing-in"}>
              <p
                class="flex items-center gap-1.5 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <T>
                  Sign in to Google in the window that just opened, using the
                  same account as your phone.
                </T>
              </p>
            </Show>
            <Show when={googleSignInStatus() === "timeout"}>
              <p class="text-xs text-destructive" role="alert">
                <T>Google sign-in timed out. Try again.</T>
              </p>
            </Show>
            <Show when={googleSignInStatus() === "failed"}>
              <p class="text-xs text-destructive" role="alert">
                <T>Couldn't open the Google sign-in window. Try again.</T>
              </p>
            </Show>
            <Show when={googleSignInStatus() === "connect-failed"}>
              <p class="text-xs text-destructive" role="alert">
                <T>Couldn't start Google Messages pairing. Try again.</T>
              </p>
            </Show>
          </div>
        </Match>

        <Match when={!challenge() && isWebGoogleAccountInfo()}>
          <div class="space-y-2 text-xs text-muted-foreground">
            <p>
              <T>
                Google Account pairing signs in to Google in Ditto Desktop and
                confirms a pairing emoji on your Android phone. The web app
                can't capture that Google Messages session directly.
              </T>
            </p>
            <p>
              <a
                href={DITTO_DESKTOP_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
              >
                <T>Get Ditto Desktop</T>
                <ExternalLink class="h-3 w-3" aria-hidden="true" />
              </a>
            </p>
          </div>
        </Match>

        <Match when={!challenge() && activeMethod() === "cookies"}>
          <Field label="Google Messages web cookie JSON">
            <Textarea
              value={cookies()}
              onInput={(event) => setCookies(event.currentTarget.value)}
              rows={5}
              placeholder='{"OSID":"…","__Secure-1PSID":"…"}'
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              disabled={submitting()}
            />
          </Field>
          <p class="text-xs text-muted-foreground">
            <T>
              Paste a JSON object exported from your Google Messages web
              session. Ditto encrypts it before storage. Never send it to anyone
              else.
            </T>
          </p>
        </Match>
      </Switch>

      <Show when={props.connector.risk === "high"}>
        <p
          class="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-muted-foreground"
          role="note"
        >
          <AlertTriangle
            class="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <Show
            when={props.connector.id === "whatsapp"}
            fallback={props.connector.setupSummary}
          >
            <T>
              This is an unofficial WhatsApp connection. WhatsApp may restrict
              or ban your account. Avoid bulk or unsolicited messages. Stop if
              you see a warning.
            </T>
          </Show>
        </p>
      </Show>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <Show when={!challenge() && alternateMethods().length > 0}>
          <div class="flex flex-wrap items-center gap-3">
            <For each={alternateMethods()}>
              {(kind) => (
                <Button
                  type="button"
                  size="sm"
                  variant="link"
                  class="h-auto p-0 text-xs"
                  onClick={() => switchMethod(kind)}
                  disabled={submitting()}
                >
                  <Show
                    when={kind === "qr"}
                    fallback={
                      <Show
                        when={hasDesktopGoogleSignIn()}
                        fallback={<T>Use Google Account sign-in instead</T>}
                      >
                        <T>Sign in with Google instead</T>
                      </Show>
                    }
                  >
                    <T>Use a QR code instead</T>
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </Show>
        <div class="ml-auto flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              stopDevicePolling()
              cancelDesktopGoogleSignIn()
              props.onCancel()
            }}
            disabled={
              submitting() &&
              !deviceChallenge() &&
              googleSignInStatus() !== "signing-in"
            }
          >
            <X class="h-3.5 w-3.5" aria-hidden="true" />
            <T>Cancel</T>
          </Button>
          <Show
            when={!deviceChallenge()}
            fallback={
              <Show when={deviceFailed()}>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const current = deviceChallenge()
                    if (deviceNeedsRestart()) {
                      void restartDevicePairing()
                    } else if (current) {
                      setDeviceFailed(false)
                      scheduleDevicePoll(current)
                    }
                  }}
                >
                  <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                  <T>Try again</T>
                </Button>
              </Show>
            }
          >
            <Show when={!isWebGoogleAccountInfo()}>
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
                      <Show
                        when={!manualChallenge() && usesDesktopGoogleSignIn()}
                        fallback={<T>Connect</T>}
                      >
                        <T>Sign in with Google</T>
                      </Show>
                    </>
                  }
                >
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <Show
                    when={googleSignInStatus() === "signing-in"}
                    fallback={<T>Connecting...</T>}
                  >
                    <T>Signing in...</T>
                  </Show>
                </Show>
              </Button>
            </Show>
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
