import { For, Show } from "solid-js"
import { z } from "zod"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { Plug } from "@/components/v2/V2AppIcons"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

const OfferSchema = z.object({
  slug: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  source: z.enum(["ditto", "composio"]),
  connectionStatus: z.literal("available"),
  connectUrl: z.string(),
})
export type ChatAppConnectionOffer = z.infer<typeof OfferSchema>

/** Only the server's flagged discovery contract can offer these local routes. */
export function parseChatAppConnectionOffers(
  value: unknown
): ChatAppConnectionOffer[] {
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === "chat_discovery"
  )
  if (
    record?.kind !== "chat_discovery" ||
    record.showConnectActions !== true ||
    !Array.isArray(record.apps) ||
    record.apps.length > 5
  )
    return []
  return record.apps.flatMap((value) => {
    const parsed = OfferSchema.safeParse(value)
    if (!parsed.success) return []
    const app = parsed.data
    if (normalizeConnectSlug(app.slug) !== app.slug) return []
    const expected = `/connections/apps?connect=${encodeURIComponent(app.slug)}&connectSource=${app.source}`
    return app.connectUrl === expected ? [app] : []
  })
}

export function isChatAppDiscoveryTool(name: string | undefined): boolean {
  return name === "search_tools" || name === "discover_apps"
}

/** Composio offers start OAuth on click; native apps retain their own setup. */
export function ChatAppConnectionsCard(props: {
  apps: ChatAppConnectionOffer[]
}) {
  const enabled = useFeature("chat_app_discovery")
  const t = useT()
  return (
    <Show when={enabled() && props.apps.length > 0}>
      <section
        class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-chat-inline-card
        data-testid="chat-app-connections"
        aria-label={t(msg("Apps you can connect"))}
      >
        <div class="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Plug size={16} aria-hidden="true" />
          <T>Available to connect</T>
        </div>
        <div class="space-y-3">
          <For each={props.apps}>
            {(app) => (
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex min-w-0 flex-1 items-center gap-3">
                  <Show
                    when={app.source === "composio" || app.slug === "teamsnap"}
                    fallback={
                      <span class="flex h-10 w-10 shrink-0 items-center justify-center">
                        <ConnectorLogo
                          provider={app.slug}
                          size={32}
                          decorative
                        />
                      </span>
                    }
                  >
                    <AppIcon
                      url={
                        app.source === "composio"
                          ? `${getAPIBaseURL()}/api/v2/composio/apps/${encodeURIComponent(app.slug)}/icon`
                          : TEAMSNAP_ICON_URL
                      }
                      alt=""
                      class="h-10 w-10"
                    />
                  </Show>
                  <span class="min-w-0 break-words text-sm font-medium">
                    {app.name}
                  </span>
                </div>
                <Show
                  when={app.source === "composio"}
                  fallback={
                    <Button
                      as="a"
                      href={app.connectUrl}
                      class="min-h-11 shrink-0"
                    >
                      {t(msg("Connect {{appName}}"), { appName: app.name })}
                    </Button>
                  }
                >
                  <ChatComposioConnectButton slug={app.slug} name={app.name} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}
