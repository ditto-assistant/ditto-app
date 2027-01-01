import { z } from "zod"
import { InstallUrlSchema } from "@/api/composio"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

const AppSchema = z.object({
  setupInstructions: z.string().optional(),
  installUrl: InstallUrlSchema,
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
