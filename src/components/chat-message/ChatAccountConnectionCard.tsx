import {
  createMemo,
  createSignal,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { z } from "zod"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { Check, Loader2, Plug } from "@/components/shell/AppIcons"
import { startMCPServerOAuth } from "@/api/mcpServers"
import { nativeAppConnectAccess } from "@/api/nativeApps"
import { useAuth } from "@/hooks/useAuth"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useConnectNativeApp, useNativeApps } from "@/hooks/useNativeApps"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { notifyError } from "@/lib/errors/notifyError"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import {
  openSignInPopup,
  requireSafeAuthorizationURL,
  UnsafeAuthorizationURLError,
} from "@/lib/oauthNavigation"
import { queryData } from "@/lib/queryData"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import { toast } from "@/lib/toast"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

/** The tool allowed to produce this card for a built-in app (backend trust binding too). */
export const OFFER_ACCOUNT_CONNECTION_TOOL = "offer_account_connection"
/** The one tool allowed to produce this card for a remote MCP server (DITTO-2575). */
export const CONNECT_MCP_SERVER_TOOL = "connect_mcp_server"
const KIND = "connector_account_action"

const ConnectorAccountActionSchema = z
  .object({
    kind: z.literal(KIND),
    action: z.enum(["add_account", "reconnect", "connect"]),
    app: z.object({
      source: z.enum(["google", "composio", "app", "mcp"]),
      slug: z.string().min(1).max(80),
      name: z.string().trim().min(1).max(200),
      provider: z.string().max(80).optional().default(""),
    }),
    account: z
      .object({
        accountId: z.string().min(1).max(400),
        connectionId: z.string().min(1).max(200),
        name: z.string().max(200).optional().default(""),
        email: z.string().max(320).optional().default(""),
      })
      .optional(),
    // A remote MCP server row the caller owns; the backend created or reused
    // it for this person (connect_mcp_server).
    mcp: z
      .object({
        serverId: z.string().min(1).max(200),
        url: z.string().url().max(2048).startsWith("https://"),
      })
      .optional(),
  })
  // An MCP card may carry any action: connect_mcp_server sends "connect" for
  // a first sign-in, "reconnect" for a row whose sign-in expired and
  // "add_account" for a second account. Each one signs in to the card's own
  // server row (mcp.serverId), so one OAuth start serves all three; only the
  // copy differs.
  .refine(
    (card) =>
      card.app.source === "mcp" ||
      card.action === "add_account" ||
      (card.action === "reconnect" && !!card.account),
    { message: "a reconnect names its account" }
  )
  .refine(
    (card) =>
      (card.app.source === "mcp") ===
        (!!card.mcp && card.mcp.serverId === card.app.slug) &&
      (card.action !== "connect" || card.app.source === "mcp"),
    { message: "an MCP card names its own server, and only it connects" }
  )
  .refine(
    (card) =>
      card.app.source !== "composio" ||
      normalizeConnectSlug(card.app.slug) === card.app.slug,
    { message: "composio slug must be canonical" }
  )
  .refine((card) => card.app.source !== "app" || card.app.provider !== "", {
    message: "a native app names its provider",
  })

export type ConnectorAccountAction = z.infer<
  typeof ConnectorAccountActionSchema
>

/**
 * Parses the card offer_account_connection or connect_mcp_server returns.
 * Only those tools' results may become this card, and each only its own kind
 * of account: a lookalike `kind` from any other tool is data.
 */
export function parseConnectorAccountAction(
  toolName: string | undefined,
  value: unknown
): ConnectorAccountAction | undefined {
  if (
    toolName !== OFFER_ACCOUNT_CONNECTION_TOOL &&
    toolName !== CONNECT_MCP_SERVER_TOOL
  )
    return undefined
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === KIND
  )
  const parsed = ConnectorAccountActionSchema.safeParse(record)
  if (!parsed.success) return undefined
  const fromMcpTool = toolName === CONNECT_MCP_SERVER_TOOL
  return (parsed.data.app.source === "mcp") === fromMcpTool
    ? parsed.data
    : undefined
}

/**
 * "Add another Gmail account" / "Reconnect work@example.com": the agent
 * offers the action, the person starts it. The button runs the same flow
 * Settings uses for that kind of account; nothing connects until the person
 * finishes signing in.
 */
export function ChatAccountConnectionCard(props: {
  action: ConnectorAccountAction
}) {
  const t = useT()
  const reconnect = () => props.action.action === "reconnect"
  const accountLabel = () => {
    const account = props.action.account
    if (!account) return ""
    if (account.name && account.email)
      return `${account.name} (${account.email})`
    return account.name || account.email
  }
  const isMcp = () => props.action.app.source === "mcp"
  const title = () =>
    props.action.action === "connect"
      ? t(msg("Connect {{appName}}"), { appName: props.action.app.name })
      : reconnect()
        ? accountLabel()
          ? t(msg("Reconnect {{account}}"), { account: accountLabel() })
          : t(msg("Reconnect {{appName}}"), { appName: props.action.app.name })
        : t(msg("Add another {{appName}} account"), {
            appName: props.action.app.name,
          })
  const detail = () =>
    isMcp()
      ? props.action.action === "add_account"
        ? t(
            msg(
              "Sign in to {{appName}} with another account. Your current {{appName}} connection stays connected."
            ),
            { appName: props.action.app.name }
          )
        : t(
            msg(
              "Sign in to {{appName}} with your own account so Ditto can use its tools. Nothing is connected until you finish."
            ),
            { appName: props.action.app.name }
          )
      : reconnect()
        ? t(
            msg(
              "Sign in to {{appName}} again so Ditto can use this account. Nothing changes until you finish."
            ),
            { appName: props.action.app.name }
          )
        : t(
            msg(
              "Sign in with the other account. Your current {{appName}} accounts stay connected."
            ),
            { appName: props.action.app.name }
          )
  const iconURL = () =>
    props.action.app.source === "composio"
      ? `${getAPIBaseURL()}/api/v2/composio/apps/${encodeURIComponent(props.action.app.slug)}/icon`
      : props.action.app.slug === "teamsnap"
        ? TEAMSNAP_ICON_URL
        : undefined
  // The visible label is the button's accessible name too: the Composio
  // button labels itself "Connect/Reconnect {{appName}}", and a voice-control
  // user says what they see (WCAG 2.5.3 Label in Name).
  const buttonLabel = () =>
    reconnect()
      ? t(msg("Reconnect {{appName}}"), { appName: props.action.app.name })
      : t(msg("Connect {{appName}}"), { appName: props.action.app.name })

  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="chat-account-connection"
      data-account-action={props.action.action}
      aria-label={title()}
    >
      <div class="flex items-start gap-3">
        <span class="flex h-10 w-10 shrink-0 items-center justify-center">
          <Show
            when={iconURL()}
            fallback={
              <ConnectorLogo
                provider={props.action.app.slug}
                size={32}
                decorative
              />
            }
          >
            {(url) => <AppIcon url={url()} alt="" class="h-10 w-10" />}
          </Show>
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-medium break-words">{title()}</h3>
          <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
            {detail()}
          </p>
          <Show when={props.action.mcp?.url}>
            {(url) => (
              <p class="mt-1 truncate font-mono text-xs text-muted-foreground">
                {url()}
              </p>
            )}
          </Show>
        </div>
      </div>
      <div class="mt-3 flex">
        <Switch>
          <Match when={props.action.app.source === "composio"}>
            <ChatComposioConnectButton
              slug={props.action.app.slug}
              name={props.action.app.name}
              reconnectId={
                reconnect() ? props.action.account?.connectionId : undefined
              }
              connectionStatus={reconnect() ? "needs_attention" : undefined}
              class="gap-2"
            >
              <Plug size={14} aria-hidden="true" />
              {buttonLabel()}
            </ChatComposioConnectButton>
          </Match>
          <Match when={props.action.app.source === "google"}>
            <GoogleAccountButton label={buttonLabel()} />
          </Match>
          <Match when={props.action.app.source === "app"}>
            <NativeAccountButton action={props.action} label={buttonLabel()} />
          </Match>
          <Match when={props.action.mcp}>
            {(mcp) => (
              <McpServerSignInButton
                serverId={mcp().serverId}
                appName={props.action.app.name}
                label={buttonLabel()}
              />
            )}
          </Match>
        </Switch>
      </div>
    </section>
  )
}

/**
 * Google's consent screen always offers the account chooser
 * (prompt=select_account), so the same flow adds a second account or signs an
 * existing one in again.
 */
function GoogleAccountButton(props: { label: string }) {
  const t = useT()
  const google = useGoogleOAuth()
  const start = async () => {
    if (google.isConnecting()) return
    try {
      await google.connect()
    } catch {
      toast.error(t(msg("Couldn't start the Google sign-in.")))
    }
  }
  return (
    <Button
      variant="outline"
      class="min-h-11 gap-2"
      aria-busy={google.isConnecting() ? "true" : undefined}
      disabled={google.isConnecting()}
      onClick={() => void start()}
    >
      <Show
        when={google.isConnecting()}
        fallback={<Plug size={14} aria-hidden="true" />}
      >
        <Loader2
          size={14}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      {props.label}
    </Button>
  )
}

function NativeAccountButton(props: {
  action: ConnectorAccountAction
  label: string
}) {
  const t = useT()
  const apps = useNativeApps(() => true)
  const native = useConnectNativeApp()
  const provider = createMemo(() => {
    const app = queryData(apps)?.apps.find(
      (app) => app.id === props.action.app.slug && app.enabled
    )
    return app?.providers.find(
      (provider) =>
        provider.id === props.action.app.provider && provider.canConnect
    )
  })
  const authorization = () => {
    const found = provider()
    const access = found ? nativeAppConnectAccess(found) : {}
    return props.action.action === "reconnect" && props.action.account
      ? { ...access, connectionId: props.action.account.connectionId }
      : access
  }
  const busy = () =>
    apps.isPending ||
    native.isConnecting(
      props.action.app.slug,
      props.action.app.provider,
      authorization()
    )
  const start = async () => {
    const found = provider()
    if (!found) {
      toast.error(t(msg("This app is not available for your account.")))
      return
    }
    try {
      await native.connect(props.action.app.slug, found.id, authorization())
    } catch {
      toast.error(
        t(msg("Couldn't start the {{appName}} sign-in."), {
          appName: props.action.app.name,
        })
      )
    }
  }
  return (
    <Button
      variant="outline"
      class="min-h-11 gap-2"
      aria-busy={busy() ? "true" : undefined}
      disabled={busy()}
      onClick={() => void start()}
    >
      <Show when={busy()} fallback={<Plug size={14} aria-hidden="true" />}>
        <Loader2
          size={14}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      {native.isChecking(
        props.action.app.slug,
        props.action.app.provider,
        authorization()
      )
        ? t(msg("Check connection"))
        : props.label}
    </Button>
  )
}

/**
 * Starts this person's own OAuth for the MCP server row connect_mcp_server
 * created or reused for them (DITTO-2575), the same way the official-app chat
 * link does: the window opens inside the click, the backend returns the
 * authorization URL (DCR + PKCE + state stay on the backend), and the card
 * shows the result once the server list reports the server connected.
 *
 * "Connected" is about this card's own row, for every action. An add_account
 * card never points at the person's already-connected row: the backend makes
 * or reuses a separate, unfinished row for the second account
 * (TestConnectMCPServerLifecyclePG). So that row reading connected means this
 * card's sign-in finished, and the card must say so after a reload too.
 */
function McpServerSignInButton(props: {
  serverId: string
  appName: string
  label: string
}) {
  const t = useT()
  const { user } = useAuth()
  const servers = useMCPServersList()
  const [busy, setBusy] = createSignal(false)
  const server = () =>
    queryData(servers)?.servers.find((each) => each.id === props.serverId)
  const connected = () => server()?.oauth_status === "connected"
  let stopWatch: (() => void) | undefined
  let mounted = true
  onCleanup(() => {
    mounted = false
    stopWatch?.()
  })

  const start = async () => {
    if (busy()) return
    const desktop = isDesktopApp()
    const owner = user()?.uid
    if (desktop && !owner) return
    const serverId = props.serverId
    const scope = getNotificationScopeRevision()
    const current = () =>
      mounted &&
      props.serverId === serverId &&
      user()?.uid === owner &&
      getNotificationScopeRevision() === scope
    // Web reserves a popup within the click. Desktop continues this exact
    // server's sign-in in Ditto web, where arbitrary provider consent is allowed.
    const popup = desktop ? undefined : (openSignInPopup() ?? undefined)
    const watch = () => {
      stopWatch?.()
      stopWatch = watchOAuthCompletion({
        refresh: () => {
          if (current()) void servers.refetch()
          else {
            stopWatch?.()
            stopWatch = undefined
          }
        },
        isComplete: () => current() && connected(),
        onComplete: () => {
          stopWatch = undefined
          if (current())
            toast.success(t(msg("{{name}} connected"), { name: props.appName }))
        },
      })
    }
    setBusy(true)
    try {
      if (desktop) {
        const url = new URL("/settings/mcp", window.location.origin)
        url.searchParams.set("reconnect", serverId)
        url.searchParams.set("apiBase", getAPIBaseURL())
        await openURLForCurrentPlatform(url.href)
        if (current()) watch()
      } else {
        const result = await startMCPServerOAuth(serverId)
        if (result.err || !result.ok) throw result.err ?? new Error("no URL")
        if (!current()) {
          popup?.close()
          return
        }
        const authorizationURL = requireSafeAuthorizationURL(
          result.ok.authorization_url
        )
        if (popup && !popup.closed) {
          popup.location.href = authorizationURL
          watch()
        } else {
          window.location.assign(authorizationURL)
        }
      }
    } catch (error) {
      popup?.close()
      if (current()) {
        // An unsafe sign-in URL is an expected refusal, not a failure to report.
        if (error instanceof UnsafeAuthorizationURLError)
          toast.error(
            t(
              msg(
                "This server's sign-in page isn't a secure https address, so Ditto didn't open it."
              )
            )
          )
        else
          notifyError(error, t, {
            operation: t(msg("Couldn't start the {{appName}} sign-in"), {
              appName: props.appName,
            }),
          })
      }
    } finally {
      if (mounted) setBusy(false)
    }
  }

  return (
    <Show
      when={!connected()}
      fallback={
        <p
          class="flex min-h-11 items-center gap-2 text-sm"
          role="status"
          data-testid="chat-mcp-connected"
        >
          <Check size={14} aria-hidden="true" />
          {t(msg("{{appName}} is connected"), { appName: props.appName })}
        </p>
      }
    >
      <Button
        variant="outline"
        class="min-h-11 gap-2"
        aria-busy={busy() ? "true" : undefined}
        disabled={busy()}
        onClick={() => void start()}
      >
        <Show when={busy()} fallback={<Plug size={14} aria-hidden="true" />}>
          <Loader2
            size={14}
            class="animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        </Show>
        {props.label}
      </Button>
    </Show>
  )
}
