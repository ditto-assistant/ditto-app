import { For, Show } from "solid-js"
import { z } from "zod"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { Check, Plug } from "@/components/v2/V2AppIcons"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

const AppSchema = z.object({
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
    if (app.connectionStatus === "connected") return [app]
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
export function ChatAppConnectionsCard(props: { apps: ChatAppDiscoveryApp[] }) {
  const enabled = useFeature("chat_app_discovery")
  const t = useT()
  return (
    <Show when={enabled() && props.apps.length > 0}>
      <section
        class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-chat-inline-card
        data-testid="chat-app-connections"
        aria-label={t(msg("Apps for this request"))}
      >
        <div class="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Plug size={16} aria-hidden="true" />
          <T>Apps for this request</T>
        </div>
        <div class="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2">
          <For each={props.apps}>
            {(app) => {
              if (app.connectionStatus === "connected")
                return (
                  <div
                    role="group"
                    aria-label={t(msg("{{appName}}, connected"), {
                      appName: app.name,
                    })}
                    data-connection-status="connected"
                    class={`${connectionTileClass} flex items-center border`}
                  >
                    <ChatAppTileIdentity app={app} />
                    <span class="mt-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--status-positive)]">
                      <Check class="size-3.5" aria-hidden="true" />
                      <T>Connected</T>
                    </span>
                  </div>
                )
              return (
                <Show
                  when={app.source === "composio"}
                  fallback={
                    <Button
                      as="a"
                      variant="outline"
                      href={app.connectUrl}
                      class={connectionTileClass}
                      aria-label={t(msg("Connect {{appName}}"), {
                        appName: app.name,
                      })}
                    >
                      <ChatAppTileIdentity app={app} />
                      <span class="mt-auto text-xs text-muted-foreground">
                        <T>Connect</T>
                      </span>
                    </Button>
                  }
                >
                  <ChatComposioConnectButton
                    slug={app.slug}
                    name={app.name}
                    class={connectionTileClass}
                  >
                    <ChatAppTileIdentity app={app} />
                    <span class="mt-auto text-xs text-muted-foreground">
                      <T>Connect</T>
                    </span>
                  </ChatComposioConnectButton>
                </Show>
              )
            }}
          </For>
        </div>
      </section>
    </Show>
  )
}

const connectionTileClass =
  "h-full min-h-24 w-full min-w-0 flex-col justify-start gap-2 whitespace-normal text-center rounded-xl border-border bg-background px-3 py-3 text-foreground shadow-none [&_svg:not([class*='size-'])]:size-8"

function ChatAppTileIdentity(props: { app: ChatAppDiscoveryApp }) {
  return (
    <>
      <Show
        when={props.app.source === "composio" || props.app.slug === "teamsnap"}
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
