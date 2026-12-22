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
import { z } from "zod"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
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
  pendingComposioAppConnect,
  pendingComposioAppReconnect,
} from "@/hooks/useComposioConnectionCompletion"
import {
  FLAG_GSC_CONNECTOR_RECOVERY,
  FLAG_INBOX_FIRST_SETUP,
} from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { GSC_CONNECTOR_SLUG } from "@/lib/desktopComposioConnect"
import { queryData } from "@/lib/queryData"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { useConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { setupTileId, useChatAppSetup } from "./chatAppSetupContext"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"
import type { JSX } from "@solidjs/web"

// Only conversational onboarding connects chat apps in the card, so its forms
// stay out of the chat bundle.
const ChatAppSetupProvider = lazy(() => import("./ChatAppSetupProvider"))

const AppSchema = z.object({
  setupInstructions: z.string().optional(),
  slug: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  source: z.enum(["ditto", "composio"]),
})
const DiscoveryAppSchema = z.discriminatedUnion("connectionStatus", [
  AppSchema.extend({
    connectionStatus: z.literal("available"),
    connectUrl: z.string(),
  }),
  AppSchema.extend({ connectionStatus: z.literal("connected") }),
  AppSchema.extend({ connectionStatus: z.literal("needs_attention") }),
  AppSchema.extend({ connectionStatus: z.literal("connecting") }),
  AppSchema.extend({ connectionStatus: z.literal("unknown") }),
])
export type ChatAppDiscoveryApp = z.infer<typeof DiscoveryAppSchema>

/** Only the server's flagged discovery contract can offer these local routes. */
export function parseChatAppDiscoveryApps(
  value: unknown
): ChatAppDiscoveryApp[] {
  return parseConnectorApps(value, "chat_discovery")
}

export function parseChatConnectorPanelApps(
  value: unknown
): ChatAppDiscoveryApp[] {
  return parseConnectorApps(value, "connector_panel")
}

function parseConnectorApps(
  value: unknown,
  kind: string
): ChatAppDiscoveryApp[] {
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === kind
  )
  if (
    record?.kind !== kind ||
    record.showConnectActions !== true ||
    !Array.isArray(record.apps) ||
    record.apps.length > 5
  )
    return []
  return record.apps.flatMap<ChatAppDiscoveryApp>((value) => {
    const parsed = DiscoveryAppSchema.safeParse(value)
    if (!parsed.success) return []
    const app = parsed.data
    if (normalizeConnectSlug(app.slug) !== app.slug) return []
    if (app.connectionStatus !== "available") return [app]
    const expected = `/connections/apps?connect=${encodeURIComponent(app.slug)}&connectSource=${app.source}`
    return app.connectUrl === expected ? [app] : []
  })
}

export function isChatAppDiscoveryTool(name: string | undefined): boolean {
  return name === "search_tools" || name === "discover_apps"
}

export function isChatConnectorPanelTool(name: string | undefined): boolean {
  return name === "present_connector_panel"
}

/** Verified connected apps are receipts; available apps remain connection controls. */
export function ChatAppConnectionsCard(props: {
  apps: ChatAppDiscoveryApp[]
  /**
   * A rollout flag that admits this card. Tiles Ditto presents in a reply are
   * always admitted (chat_app_discovery is retired); setup passes its own.
   */
  flag?: string
  /** The card's heading; defaults to "Apps for this request". */
  title?: string
  /**
   * Drawn at the card's foot with the apps verified connected so far: how
   * setup's cards take their answer in the chat (DITTO-2777).
   */
  footer?: (connected: Accessor<ChatAppDiscoveryApp[]>) => JSX.Element
}) {
  const flag = props.flag
  const enabled = flag ? useFeature(flag) : () => true
  // During conversational onboarding nothing leaves the chat (DITTO-2778): a
  // chat app connects inside this card, never in a dialog or in Settings.
  const onboardingPhase = useConversationalOnboarding()
  const inOnboarding = () => onboardingPhase() !== null
  return (
    <Show when={enabled() && props.apps.length > 0}>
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
  const setupChat = useFeature(FLAG_INBOX_FIRST_SETUP)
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
              if (live?.connectionStatus !== "needs_attention") return undefined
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
          <p class="mt-3 text-sm leading-relaxed text-muted-foreground">
            <strong>{app.name}:</strong> {app.setupInstructions}
          </p>
        )}
      </For>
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
