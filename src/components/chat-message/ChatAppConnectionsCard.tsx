import {
  type Accessor,
  createMemo,
  createUniqueId,
  For,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
} from "solid-js"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
import { AppInstallStep } from "@/components/apps/AppInstallStep"
import { AccountReach } from "@/components/apps/ConnectionReach"
import ConnectorLogo, {
  hasBundledBrandLogo,
} from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { Check, Plug } from "@/components/shell/AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useBrandedConnectors } from "@/api/brandedConnectors"
import { useMCPServersList } from "@/hooks/useMCPServers"
import {
  findOfficialMcpServer,
  officialMcpAppStatus,
} from "@/components/apps/officialMcpApps"
import { brandedConnectorForKey } from "@/lib/brandedConnectors"
import {
  isSavedComposioConnection,
  pendingComposioAppConnect,
  pendingComposioAppReconnect,
} from "@/hooks/useComposioConnectionCompletion"
import { FLAG_GSC_CONNECTOR_RECOVERY } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { GSC_CONNECTOR_SLUG } from "@/lib/desktopComposioConnect"
import { queryData } from "@/lib/queryData"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { useConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { useInboxFirstSetup } from "@/components/onboarding/setupVariant"
import { setupTileId, useChatAppSetup } from "./chatAppSetupContext"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"
import type { JSX } from "@solidjs/web"
import { type ChatAppDiscoveryApp } from "./chatAppConnectionsCardProtocol"

// Only conversational onboarding connects chat apps in the card, so its forms
// stay out of the chat bundle.
const ChatAppSetupProvider = lazy(() => import("./ChatAppSetupProvider"))

/** Verified connected apps are receipts; available apps remain connection controls. */
export function ChatAppConnectionsCard(props: {
  apps: ChatAppDiscoveryApp[]
  /** The card's heading; defaults to "Apps for this request". */
  title?: string
  /**
   * Drawn at the card's foot with the apps verified connected so far: how
   * setup's cards take their answer in the chat (DITTO-2777).
   */
  footer?: (connected: Accessor<ChatAppDiscoveryApp[]>) => JSX.Element
}) {
  // During conversational onboarding nothing leaves the chat (DITTO-2778): a
  // chat app connects inside this card, never in a dialog or in Settings.
  const onboardingPhase = useConversationalOnboarding()
  const inOnboarding = () => onboardingPhase() !== null
  return (
    <Show when={props.apps.length > 0}>
      <Show when={inOnboarding()} fallback={<CardBody {...props} />}>
        <OptionalLazyBoundary
          name="ChatAppSetupProvider"
          fallback={<CardBody {...props} setupLoading />}
        >
          <Loading fallback={<CardBody {...props} setupLoading />}>
            <ChatAppSetupProvider>
              <CardBody {...props} />
            </ChatAppSetupProvider>
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </Show>
  )
}

function CardBody(props: {
  apps: ChatAppDiscoveryApp[]
  title?: string
  footer?: (connected: Accessor<ChatAppDiscoveryApp[]>) => JSX.Element
  /** In setup, while the connect forms are still loading. */
  setupLoading?: boolean
}) {
  const t = useT()
  const setup = useChatAppSetup()
  // A chat app in setup is a button for its form under the tiles; outside
  // setup it is today's link to Settings › Apps.
  const inSetup = () => !!setup || !!props.setupLoading
  // The setup chat answers a connection in its own card (DITTO-2778); it
  // ships behind its flag, and off, a connection asks for Ditto's reply here
  // as it always has.
  const setupChat = useInboxFirstSetup()
  const gscRecovery = useFeature(FLAG_GSC_CONNECTOR_RECOVERY)
  const isGscRecovery = (slug: string) =>
    gscRecovery() && slug === GSC_CONNECTOR_SLUG
  const panelBase = createUniqueId()
  const panelId = (slug: string) => `${panelBase}-${slug}`
  const { user } = useAuth()
  const slugs = createMemo(() =>
    [
      ...new Set(
        props.apps
          .filter((app) => app.source === "composio")
          .map((app) => app.slug)
      ),
    ].sort()
  )
  // One small, shared-cache lookup per panel; completion invalidates this same
  // catalog. Never start OAuth or completion POSTs just to read a saved tile.
  const catalog = useComposioApps(() => ({
    slugs: slugs(),
    limit: 5,
    enabled: slugs().length > 0,
  }))
  const brandedMcpConnectorIds = createMemo(() =>
    [
      ...new Set(
        props.apps
          .filter(
            (app) => app.source === "ditto" && app.slug.startsWith("mcp-")
          )
          .map((app) => app.slug.slice("mcp-".length))
          .filter(Boolean)
      ),
    ].sort()
  )
  const mcpServers = useMCPServersList(
    () => brandedMcpConnectorIds().length > 0,
    {
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
    }
  )
  const brandedConnectors = useBrandedConnectors(
    () => brandedMcpConnectorIds().length > 0
  )
  const liveBrandedMcpStatuses = createMemo(() => {
    void user()?.uid
    const ids = brandedMcpConnectorIds()
    const statuses = new Map<string, string>()
    const data = queryData(mcpServers)
    if (
      ids.length === 0 ||
      !user()?.uid ||
      mcpServers.isPending ||
      mcpServers.isPlaceholderData ||
      (mcpServers.isError && !mcpServers.dataUpdatedAt) ||
      !data
    ) {
      return statuses
    }
    const servers = data.servers
    const catalogById = new Map(
      (queryData(brandedConnectors)?.connectors ?? []).map((connector) => [
        connector.id.toLowerCase(),
        connector,
      ])
    )
    const catalogPending = brandedConnectors.isPending
    for (const id of ids) {
      const connector =
        catalogById.get(id.toLowerCase()) ?? brandedConnectorForKey(id)
      const best = connector
        ? findOfficialMcpServer(connector, servers)
        : (() => {
            const matches = servers.filter(
              (server) =>
                server.connector?.id.toLowerCase() === id.toLowerCase()
            )
            return (
              matches.find(
                (server) =>
                  officialMcpAppStatus(server, server.connector) === "connected"
              ) ??
              matches.find((server) => server.config.auth_type === "oauth") ??
              matches[0]
            )
          })()
      if (!best) {
        if (!connector && catalogPending) continue
        statuses.set(`mcp-${id}`, "available")
        continue
      }
      const next = officialMcpAppStatus(best, connector ?? best.connector)
      statuses.set(`mcp-${id}`, next === "attention" ? "needs_attention" : next)
    }
    return statuses
  })
  const liveApps = createMemo(() => {
    void user()?.uid
    const selected = slugs()
    if (!user()?.uid || catalog.isPending || catalog.isPlaceholderData)
      return new Map<string, import("@/api/composio").ComposioApp>()
    const data = queryData(catalog)
    return new Map(
      data?.pages.flatMap((page) =>
        page.apps
          .filter((app) => selected.includes(app.slug))
          .map((app) => [app.slug, app] as const)
      ) ?? []
    )
  })
  const label = (status: string) => {
    switch (status) {
      case "connected":
        return t(msg("Connected"))
      case "needs_attention":
        return t(msg("Needs attention"))
      case "connecting":
        return t(msg("Connecting"))
      case "not_finished":
        return t(msg("Not finished"))
      case "setup_required":
        return t(msg("Setup required"))
      case "paid_plan":
        return t(msg("Unavailable for this account"))
      case "coming_soon":
        return t(msg("Coming soon"))
      case "unknown":
        return t(msg("Status unavailable"))
      default:
        return t(msg("Connect"))
    }
  }
  /**
   * A saved account whose reconnect this browser is not following (it expired,
   * or began elsewhere). The server says "connecting" for it, as for a first
   * sign-in; the catalog shows it as needing attention, so this card does too.
   */
  const untrackedReconnect = (app: ChatAppDiscoveryApp) => {
    const live = liveApps().get(app.slug)
    const uid = user()?.uid
    if (!uid || live?.connectionStatus !== "connecting") return undefined
    const connect = pendingComposioAppConnect(uid, app.slug)
    if (connect && !connect.notFinished) return undefined
    return live.connections.find(
      (connection) =>
        (connection.status === "INITIATED" ||
          connection.status === "INITIALIZING") &&
        isSavedComposioConnection(uid, connection)
    )
  }
  const effectiveStatus = (app: ChatAppDiscoveryApp): string => {
    if (app.source !== "composio") {
      return (
        setup?.status(app.slug) ??
        liveBrandedMcpStatuses().get(app.slug) ??
        app.connectionStatus
      )
    }
    const current =
      liveApps().get(app.slug)?.connectionStatus ?? app.connectionStatus
    const uid = user()?.uid
    if (uid && isGscRecovery(app.slug) && current === "connecting") {
      const connectAttempt = pendingComposioAppConnect(uid, app.slug)
      if (connectAttempt?.notFinished) return "not_finished"
    }
    const attempt = uid ? pendingComposioAppReconnect(uid, app.slug) : undefined
    if (attempt && (current === "connected" || current === "connecting")) {
      return attempt.verifying ? "connecting" : "needs_attention"
    }
    if (untrackedReconnect(app)) return "needs_attention"
    // The server says "connecting" until the provider gives up on the attempt.
    // Someone who closed the window must not wait that out to try again.
    if (
      uid &&
      current === "connecting" &&
      pendingComposioAppConnect(uid, app.slug)?.notFinished
    )
      return "not_finished"
    return current
  }
  const connected = createMemo(() =>
    props.apps.filter((app) => effectiveStatus(app) === "connected")
  )
  const openApp = () => {
    const slug = setup?.open()
    return slug ? props.apps.find((app) => app.slug === slug) : undefined
  }
  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="chat-app-connections"
      aria-label={props.title ?? t(msg("Apps for this request"))}
    >
      <div class="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
        <Plug size={16} aria-hidden="true" />
        {props.title ?? t(msg("Apps for this request"))}
      </div>
      <div class="chat-app-tiles grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2">
        <For each={props.apps}>
          {(app) => {
            const reconnectAttempt = () => {
              const uid = user()?.uid
              return uid
                ? pendingComposioAppReconnect(uid, app.slug)
                : undefined
            }
            const status = () => effectiveStatus(app)
            const reconnectId = () => {
              const live = liveApps().get(app.slug)
              const attempt = reconnectAttempt()
              // Closure can be COOP, not cancellation. Keep late callback
              // verification queued, but let the user retry explicitly.
              if (
                status() === "needs_attention" &&
                attempt &&
                live?.connections.some(
                  (connection) => connection.id === attempt.id
                )
              )
                return attempt.id
              if (live?.connectionStatus !== "needs_attention")
                return attempt ? undefined : untrackedReconnect(app)?.id
              const broken = live.connections.filter(
                (connection) =>
                  connection.needsReconnect || connection.status !== "ACTIVE"
              )
              // The server also marks abandoned INITIATED/INITIALIZING and
              // disabled ACTIVE grants as needing attention. Fresh pending
              // grants remain non-actionable because their app is connecting.
              const candidates = broken.length ? broken : live.connections
              return (
                candidates.find((connection) => connection.isDefault) ??
                candidates[0]
              )?.id
            }
            const identity = () => (
              <>
                <ChatAppTileIdentity app={app} />
                <span
                  class={`mt-auto inline-flex items-center gap-1 text-xs ${status() === "connected" ? "font-medium text-[var(--status-positive)]" : "text-muted-foreground"}`}
                >
                  <Show when={status() === "connected"}>
                    <Check class="size-3.5" aria-hidden="true" />
                  </Show>
                  {status() === "needs_attention" && reconnectId()
                    ? t(msg("Reconnect"))
                    : label(status())}
                </span>
              </>
            )
            const receipt = () => (
              <div
                role="group"
                aria-label={
                  status() === "connected"
                    ? t(msg("{{appName}}, connected"), { appName: app.name })
                    : t(msg("{{appName}}: {{status}}"), {
                        appName: app.name,
                        status: label(status()),
                      })
                }
                data-connection-status={status()}
                // In setup an app's panel can outlive its button (it starts
                // connecting); closing the panel returns focus here.
                id={inSetup() ? setupTileId(panelId(app.slug)) : undefined}
                tabindex={inSetup() ? -1 : undefined}
                // Focus lands here when its panel closes: show where it is.
                class={`${connectionTileClass} flex items-center border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
              >
                {identity()}
              </div>
            )
            return (
              <Show
                when={app.source === "composio"}
                fallback={
                  <Switch>
                    {/* Setup: the app's form opens in this card. An app this
                        account cannot connect here (a paid plan, coming
                        soon), or one already connecting, is a receipt that
                        says so: no second attempt on top of the first. */}
                    <Match
                      when={
                        inSetup() &&
                        status() !== "connected" &&
                        status() !== "connecting" &&
                        status() !== "paid_plan" &&
                        status() !== "coming_soon"
                      }
                    >
                      <Button
                        type="button"
                        variant="outline"
                        id={setupTileId(panelId(app.slug))}
                        class={connectionTileClass}
                        aria-label={t(msg("Connect {{appName}}"), {
                          appName: app.name,
                        })}
                        aria-expanded={
                          setup?.open() === app.slug ? "true" : "false"
                        }
                        // Only the open app's panel exists to point at.
                        aria-controls={
                          setup?.open() === app.slug
                            ? panelId(app.slug)
                            : undefined
                        }
                        aria-busy={setup ? undefined : "true"}
                        disabled={!setup}
                        data-connection-status={status()}
                        onClick={() => setup?.toggle(app.slug)}
                      >
                        {identity()}
                      </Button>
                    </Match>
                    <Match
                      when={
                        !inSetup() &&
                        app.connectionStatus === "available" &&
                        (status() === "available" ||
                          (app.slug.startsWith("mcp-") &&
                            status() === "needs_attention"))
                      }
                    >
                      <Button
                        as="a"
                        variant="outline"
                        href={
                          app.connectionStatus === "available"
                            ? app.connectUrl
                            : undefined
                        }
                        class={connectionTileClass}
                        aria-label={t(msg("Connect {{appName}}"), {
                          appName: app.name,
                        })}
                      >
                        {identity()}
                      </Button>
                    </Match>
                    <Match when>{receipt()}</Match>
                  </Switch>
                }
              >
                <ChatComposioConnectButton
                  slug={app.slug}
                  name={app.name}
                  // The setup chat answers in this card, not with a reply
                  // elsewhere.
                  reply={!(inSetup() && setupChat())}
                  gscRecovery={isGscRecovery(app.slug)}
                  pendingConnectionId={
                    isGscRecovery(app.slug)
                      ? ((user()?.uid
                          ? pendingComposioAppConnect(user()!.uid, app.slug)?.id
                          : undefined) ??
                        liveApps()
                          .get(app.slug)
                          ?.connections.find(
                            (connection) =>
                              connection.status === "INITIATED" ||
                              connection.status === "INITIALIZING"
                          )?.id)
                      : undefined
                  }
                  class={connectionTileClass}
                  connectionStatus={status()}
                  reconnectId={reconnectId()}
                  statusLabel={
                    status() === "needs_attention" && reconnectId()
                      ? t(msg("Reconnect"))
                      : label(status())
                  }
                >
                  {identity()}
                </ChatComposioConnectButton>
              </Show>
            )
          }}
        </For>
      </div>
      <For
        each={props.apps.filter(
          (app) => app.setupInstructions && effectiveStatus(app) !== "connected"
        )}
      >
        {(app) => (
          <Show
            when={app.installUrl}
            fallback={
              <p class="mt-3 text-sm leading-relaxed text-muted-foreground">
                <strong>{app.name}:</strong> {app.setupInstructions}
              </p>
            }
          >
            {(installUrl) => (
              <AppInstallStep
                class="mt-3"
                name={app.name}
                installUrl={installUrl()}
              />
            )}
          </Show>
        )}
      </For>
      {/* A connect link means an account of the person's own. Said here,
          because the link opens Settings outside this Space. */}
      <Show
        when={props.apps.some(
          (app) =>
            !app.slug.startsWith("mcp-") &&
            (app.source === "composio" ||
              app.connectionStatus === "available") &&
            effectiveStatus(app) !== "connected"
        )}
      >
        <AccountReach class="mt-3" />
      </Show>
      <Show
        when={props.apps.some(
          (app) =>
            app.slug.startsWith("mcp-") &&
            app.connectionStatus === "available" &&
            effectiveStatus(app) !== "connected"
        )}
      >
        <AccountReach mcp class="mt-3" />
      </Show>
      {/* The open app's form, under the tiles: in the chat, not over it. */}
      <Show when={openApp()}>
        {(app) =>
          setup && (
            <setup.Panel
              slug={app().slug}
              name={app().name}
              id={panelId(app().slug)}
            />
          )
        }
      </Show>
      {props.footer?.(connected)}
    </section>
  )
}

const connectionTileClass =
  "h-full min-h-24 w-full min-w-0 flex-col justify-start gap-2 whitespace-normal text-center rounded-xl border-border bg-background px-3 py-3 text-foreground shadow-none [&_svg:not([class*='size-'])]:size-8"

function ChatAppTileIdentity(props: { app: ChatAppDiscoveryApp }) {
  return (
    <>
      {/* A bundled first-party mark wins over the remote catalog icon, so a
          Composio-sourced Slack tile still shows Slack's logo (DITTO-2572). */}
      <Show
        when={
          (props.app.source === "composio" &&
            !hasBundledBrandLogo(props.app.slug)) ||
          props.app.slug === "teamsnap"
        }
        fallback={
          <span class="flex h-10 w-10 shrink-0 items-center justify-center">
            <ConnectorLogo provider={props.app.slug} size={32} decorative />
          </span>
        }
      >
        <AppIcon
          url={
            props.app.source === "composio"
              ? `${getAPIBaseURL()}/api/v2/composio/apps/${encodeURIComponent(props.app.slug)}/icon`
              : TEAMSNAP_ICON_URL
          }
          alt=""
          class="h-10 w-10"
        />
      </Show>
      <span class="max-w-full min-w-0 break-words text-sm font-medium">
        {props.app.name}
      </span>
    </>
  )
}
