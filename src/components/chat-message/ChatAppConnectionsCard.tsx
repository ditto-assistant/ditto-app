import { For, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Plug } from "@/components/v2/V2AppIcons"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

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

/** Starts at the existing exact-app review; authorization needs the user's next click. */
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
                <span class="min-w-0 break-words text-sm font-medium">
                  {app.name}
                </span>
                <Button as="a" href={app.connectUrl} class="min-h-11 shrink-0">
                  {t(msg("Connect {{appName}}"), { appName: app.name })}
                </Button>
              </div>
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}
