import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import type { MCPServer } from "@/api/mcpServers"
import { ACCOUNT_PLUGIN_SCOPE } from "@/api/plugins"
import type { NativeCatalogApp } from "@/components/apps/AppCatalog"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useCreateMCPServer,
  useMCPServersList,
  useStartMCPServerOAuth,
} from "@/hooks/useMCPServers"
import { usePluginList } from "@/hooks/usePlugins"
import { msg, useT } from "@/i18n"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
import { track } from "@/lib/analytics"
import { bundleForApp, installForApp } from "@/lib/pluginSkills"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  findOfficialMcpServer,
  forgetOfficialMcpRedirect,
  OFFICIAL_MCP_APPS,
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
 * Catalog entries for vendors' own MCP servers (see officialMcpApps.ts).
 * Empty until the person's server list has really loaded: the list query's
 * placeholder is an empty list, which is not evidence that nothing is
 * connected. A failed refresh keeps the last loaded list.
 */
export function useOfficialMcpApps(): OfficialMcpApps {
  const t = useT()
  const { user } = useAuth()
  const serversQuery = useMCPServersList()
  const createServer = useCreateMCPServer()
  const startOAuth = useStartMCPServerOAuth()
  const [busySlug, setBusySlug] = createSignal("")
  // Skills a vendor bundles with its app (DITTO-1580). Optional: a failed or
  // missing list only hides the offer; connecting never waits on it.
  const plugins = usePluginList(() => ACCOUNT_PLUGIN_SCOPE)
  const [skillsReview, setSkillsReview] = createSignal<OfficialMcpApp>()
  const stops = new Map<string, () => void>()
  let mounted = true
  onCleanup(() => {
    mounted = false
    for (const stop of stops.values()) stop()
    stops.clear()
  })

  const loaded = () =>
    !serversQuery.isPlaceholderData &&
    (serversQuery.isSuccess || serversQuery.isRefetchError)
  const servers = (): MCPServer[] => queryData(serversQuery)?.servers ?? []

  const description = (app: OfficialMcpApp): string => {
    switch (app.slug) {
      case "granola":
        return t(
          msg(
            "Search your Granola meeting notes, transcripts and action items. Signs in with your Granola account."
          )
        )
      case "netlify":
        return t(
          msg(
            "Look up your Netlify projects, deploys and build logs. Signs in with your Netlify account."
          )
        )
      case "wispr-flow":
        return t(
          msg(
            "Search your Wispr Flow meeting notes, transcripts and tasks. Signs in with your Wispr Flow account."
          )
        )
      case "highlevel":
        return t(
          msg(
            "Work with your HighLevel contacts, opportunities, calendars and more. Sign in with HighLevel and choose which sub-accounts Ditto can use. Ditto asks before running any HighLevel action."
          )
        )
      case "leadpoet":
        return t(
          msg(
            "Find B2B leads, run email and LinkedIn outreach and manage your sales pipeline. Signs in with your Leadpoet account. Ditto asks before anything that sends, spends credits or changes records."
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

  // Back from a full-page sign-in (see rememberOfficialMcpRedirect): announce
  // it once the list shows the result, then forget it either way.
  const redirectedSlug = pendingOfficialMcpRedirect()
  createEffect(
    () => {
      if (!redirectedSlug || !loaded()) return undefined
      const app = OFFICIAL_MCP_APPS.find((each) => each.slug === redirectedSlug)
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
    if (busySlug() === app.slug) return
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
    const desktop = isDesktopApp()
    const owner = desktop ? user()?.uid : undefined
    if (desktop && !owner) return
    // The browser needs a popup reserved within the originating click.
    const popup = desktop
      ? undefined
      : (window.open("about:blank", "_blank", "width=600,height=720") ??
        undefined)
    setBusySlug(app.slug)
    try {
      track("apps", { action: "official_mcp_connect", app: app.slug })
      let server = existing
      if (!server) {
        server = await createServer.mutate(officialMcpServerRequest(app))
        // Wait for the list to show the new server before another click can
        // happen, so a retry (after a failed sign-in start, say) reuses it
        // instead of creating a second one.
        await serversQuery.refetch()
      }
      const result = await startOAuth.mutate(server.id)
      if (desktop) {
        if (!mounted || user()?.uid !== owner) return
        try {
          await openURLForCurrentPlatform(result.authorization_url)
        } catch {
          toast.error(t(msg("Could not open the sign-in window. Try again.")))
          return
        }
        if (mounted && user()?.uid === owner) watch(app)
      } else if (popup && !popup.closed) {
        popup.location.href = result.authorization_url
        watch(app)
      } else {
        rememberOfficialMcpRedirect(app.slug)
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
    return OFFICIAL_MCP_APPS.map((app) => {
      const status = officialMcpAppStatus(findOfficialMcpServer(app, servers()))
      const listed = queryData(plugins)
      const bundle = bundleForApp(app.slug, listed?.bundles ?? [])
      return {
        slug: `mcp-${app.slug}`,
        logoKey: app.slug,
        name: app.name,
        description: description(app),
        categories: app.categories,
        connected: status === "connected",
        status,
        connecting: busySlug() === app.slug,
        onConnect: status === "connected" ? undefined : () => void connect(app),
        onManage: () => requestSettings("mcp"),
        // A chat "Connect" link for this app starts its sign-in rather than
        // opening the MCP settings list (DITTO-2357).
        onLinkConnect:
          status === "available" ? () => void connect(app) : undefined,
        skills: bundle
          ? {
              vendor: app.name,
              installed: !!installForApp(app.slug, listed?.installs ?? []),
              onAdd: () => setSkillsReview(app),
            }
          : undefined,
      }
    })
  })

  return {
    apps,
    isError: () => serversQuery.isError,
    isPending: () => !loaded() && !serversQuery.isError,
    retry: () => void serversQuery.refetch(),
    skillsReview,
    closeSkillsReview: () => setSkillsReview(undefined),
  }
}
