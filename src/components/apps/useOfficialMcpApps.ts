import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import { useBrandedConnectors } from "@/api/brandedConnectors"
import type { MCPServer } from "@/api/mcpServers"
import { ACCOUNT_PLUGIN_SCOPE } from "@/api/plugins"
import type { NativeCatalogApp } from "@/components/apps/AppCatalog"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useCreateMCPServer,
  useMCPServersList,
  useStartMCPServerOAuth,
} from "@/hooks/useMCPServers"
import { usePluginList } from "@/hooks/usePlugins"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"
import { bundleForApp, installForApp } from "@/lib/pluginSkills"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  findOfficialMcpServer,
  forgetOfficialMcpRedirect,
  type OfficialMcpApp,
  officialMcpAppStatus,
  officialMcpServerRequest,
  pendingOfficialMcpRedirect,
  rememberOfficialMcpRedirect,
} from "./officialMcpApps"

export type OfficialMcpApps = {
  apps: Accessor<NativeCatalogApp[]>
  /** The person's server list failed to load or refresh. */
  isError: Accessor<boolean>
  /** The entries are not known yet: the server list has not loaded. */
  isPending: Accessor<boolean>
  retry: () => void
  /** The app whose bundled skills are being reviewed, if any. */
  skillsReview: Accessor<OfficialMcpApp | undefined>
  closeSkillsReview: () => void
}

/**
 * Catalog entries for vendors' own MCP servers: the branded connectors the
 * backend registry serves (see officialMcpApps.ts). Empty until both the
 * catalog and the person's server list have really loaded: the list query's
 * placeholder is an empty list, which is not evidence that nothing is
 * connected. A failed refresh keeps the last loaded list.
 */
export function useOfficialMcpApps(): OfficialMcpApps {
  const t = useT()
  const serversQuery = useMCPServersList()
  const catalogQuery = useBrandedConnectors()
  const createServer = useCreateMCPServer()
  const startOAuth = useStartMCPServerOAuth()
  const [busySlug, setBusySlug] = createSignal("")
  // Skills a vendor bundles with its app (DITTO-1580). Optional: a failed or
  // missing list only hides the offer; connecting never waits on it.
  const plugins = usePluginList(() => ACCOUNT_PLUGIN_SCOPE)
  const [skillsReview, setSkillsReview] = createSignal<OfficialMcpApp>()
  const stops = new Map<string, () => void>()
  onCleanup(() => {
    for (const stop of stops.values()) stop()
    stops.clear()
  })

  const loaded = () =>
    !serversQuery.isPlaceholderData &&
    (serversQuery.isSuccess || serversQuery.isRefetchError) &&
    (catalogQuery.isSuccess || catalogQuery.isRefetchError)
  const servers = (): MCPServer[] => queryData(serversQuery)?.servers ?? []
  const catalog = (): OfficialMcpApp[] =>
    queryData(catalogQuery)?.connectors ?? []

  // The registry's English copy, translated by its exact text.
  const description = (app: OfficialMcpApp): string => t(app.description)

  const watch = (app: OfficialMcpApp) => {
    stops.get(app.id)?.()
    const stop = watchOAuthCompletion({
      refresh: () => void serversQuery.refetch(),
      isComplete: () =>
        officialMcpAppStatus(findOfficialMcpServer(app, servers())) ===
        "connected",
      onComplete: () => {
        stops.delete(app.id)
        toast.success(t(msg("{{name}} connected"), { name: app.name }))
      },
    })
    stops.set(app.id, () => {
      stop()
      stops.delete(app.id)
    })
  }

  // Back from a full-page sign-in (see rememberOfficialMcpRedirect): announce
  // it once the list shows the result, then forget it either way.
  const redirectedSlug = pendingOfficialMcpRedirect()
  createEffect(
    () => {
      if (!redirectedSlug || !loaded()) return undefined
      const app = catalog().find((each) => each.id === redirectedSlug)
      if (!app) return { app: undefined, connected: false }
      const connected =
        officialMcpAppStatus(findOfficialMcpServer(app, servers())) ===
        "connected"
      return { app, connected }
    },
    (result) => {
      if (!result) return
      forgetOfficialMcpRedirect()
      if (result.app && result.connected)
        toast.success(t(msg("{{name}} connected"), { name: result.app.name }))
    }
  )

  const connect = async (app: OfficialMcpApp) => {
    if (busySlug() === app.id) return
    const existing = findOfficialMcpServer(app, servers())
    // A server saved without OAuth cannot be signed in from here, and signing
    // in to a disabled one would never finish; its settings are where either
    // can be fixed or removed.
    if (
      existing &&
      (existing.config.auth_type !== "oauth" || !existing.enabled)
    ) {
      requestSettings("mcp")
      return
    }
    // Open the window inside the click: popup blockers allow nothing later.
    const popup =
      window.open("about:blank", "_blank", "width=600,height=720") ?? undefined
    setBusySlug(app.id)
    try {
      track("apps", { action: "official_mcp_connect", app: app.id })
      let server = existing
      if (!server) {
        server = await createServer.mutate(officialMcpServerRequest(app))
        // Wait for the list to show the new server before another click can
        // happen, so a retry (after a failed sign-in start, say) reuses it
        // instead of creating a second one.
        await serversQuery.refetch()
      }
      const result = await startOAuth.mutate(server.id)
      if (popup && !popup.closed) {
        popup.location.href = result.authorization_url
        watch(app)
      } else {
        rememberOfficialMcpRedirect(app.id)
        window.location.assign(result.authorization_url)
      }
    } catch {
      // The mutation hooks already showed the error.
      popup?.close()
    } finally {
      setBusySlug("")
    }
  }

  const apps = createMemo<NativeCatalogApp[]>(() => {
    if (!loaded()) return []
    return catalog().map((app) => {
      const status = officialMcpAppStatus(findOfficialMcpServer(app, servers()))
      const listed = queryData(plugins)
      const bundle = bundleForApp(app.id, listed?.bundles ?? [])
      return {
        slug: `mcp-${app.id}`,
        logoKey: app.id,
        logoUrl: brandedConnectorLogoURL(app),
        name: app.name,
        description: description(app),
        categories: app.categories,
        connected: status === "connected",
        status,
        connecting: busySlug() === app.id,
        onConnect: status === "connected" ? undefined : () => void connect(app),
        onManage: () => requestSettings("mcp"),
        // A chat "Connect" link for this app starts its sign-in rather than
        // opening the MCP settings list (DITTO-2357).
        onLinkConnect:
          status === "available" ? () => void connect(app) : undefined,
        skills: bundle
          ? {
              vendor: app.name,
              installed: !!installForApp(app.id, listed?.installs ?? []),
              onAdd: () => setSkillsReview(app),
            }
          : undefined,
      }
    })
  })

  return {
    apps,
    isError: () => serversQuery.isError || catalogQuery.isError,
    isPending: () =>
      !loaded() && !serversQuery.isError && !catalogQuery.isError,
    retry: () => {
      void serversQuery.refetch()
      void catalogQuery.refetch()
    },
    skillsReview,
    closeSkillsReview: () => setSkillsReview(undefined),
  }
}
