import { type Accessor, createMemo, createSignal, onCleanup } from "solid-js"
import type { MCPServer } from "@/api/mcpServers"
import type { NativeCatalogApp } from "@/components/apps/AppCatalog"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useCreateMCPServer,
  useMCPServersList,
  useStartMCPServerOAuth,
} from "@/hooks/useMCPServers"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  findOfficialMcpServer,
  OFFICIAL_MCP_APPS,
  type OfficialMcpApp,
  officialMcpAppStatus,
  officialMcpServerRequest,
} from "./officialMcpApps"

/**
 * Catalog entries for vendors' own MCP servers (see officialMcpApps.ts).
 * Empty until the person's server list has really loaded: the list query's
 * placeholder is an empty list, which is not evidence that nothing is
 * connected.
 */
export function useOfficialMcpApps(): Accessor<NativeCatalogApp[]> {
  const t = useT()
  const serversQuery = useMCPServersList()
  const createServer = useCreateMCPServer()
  const startOAuth = useStartMCPServerOAuth()
  const [busySlug, setBusySlug] = createSignal("")
  const stops = new Map<string, () => void>()
  onCleanup(() => {
    for (const stop of stops.values()) stop()
    stops.clear()
  })

  const loaded = () => serversQuery.isSuccess && !serversQuery.isPlaceholderData
  const servers = (): MCPServer[] => queryData(serversQuery)?.servers ?? []

  const description = (app: OfficialMcpApp): string => {
    switch (app.slug) {
      case "granola":
        return t(
          msg(
            "Search your Granola meeting notes, transcripts and action items. Signs in with your Granola account."
          )
        )
      default:
        return ""
    }
  }

  const watch = (app: OfficialMcpApp) => {
    stops.get(app.slug)?.()
    const stop = watchOAuthCompletion({
      refresh: () => void serversQuery.refetch(),
      isComplete: () =>
        officialMcpAppStatus(findOfficialMcpServer(app, servers())) ===
        "connected",
      onComplete: () => {
        stops.delete(app.slug)
        toast.success(t(msg("{{name}} connected"), { name: app.name }))
      },
    })
    stops.set(app.slug, () => {
      stop()
      stops.delete(app.slug)
    })
  }

  const connect = async (app: OfficialMcpApp) => {
    const existing = findOfficialMcpServer(app, servers())
    // A server saved without OAuth cannot be signed in from here; its
    // settings are where it can be fixed or removed.
    if (existing && existing.config.auth_type !== "oauth") {
      requestSettings("mcp")
      return
    }
    // Open the window inside the click: popup blockers allow nothing later.
    const popup =
      window.open("about:blank", "_blank", "width=600,height=720") ?? undefined
    setBusySlug(app.slug)
    try {
      track("apps", { action: "official_mcp_connect", app: app.slug })
      const server =
        existing ?? (await createServer.mutate(officialMcpServerRequest(app)))
      const result = await startOAuth.mutate(server.id)
      if (popup && !popup.closed) {
        popup.location.href = result.authorization_url
        watch(app)
      } else {
        window.location.assign(result.authorization_url)
      }
    } catch {
      // The mutation hooks already showed the error.
      popup?.close()
    } finally {
      setBusySlug("")
    }
  }

  return createMemo<NativeCatalogApp[]>(() => {
    if (!loaded()) return []
    return OFFICIAL_MCP_APPS.map((app) => {
      const status = officialMcpAppStatus(findOfficialMcpServer(app, servers()))
      return {
        slug: `mcp-${app.slug}`,
        name: app.name,
        description: description(app),
        categories: app.categories,
        connected: status === "connected",
        status,
        connecting: busySlug() === app.slug,
        onConnect: status === "connected" ? undefined : () => void connect(app),
        onManage: () => requestSettings("mcp"),
      }
    })
  })
}
