import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  snapshot,
} from "solid-js"
import { useBrandedConnectors } from "@/api/brandedConnectors"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import type { MCPServer } from "@/api/mcpServers"
import { ACCOUNT_PLUGIN_SCOPE } from "@/api/plugins"
import type { NativeCatalogApp } from "@/components/apps/AppCatalog"
import type { SettingsAppStatus } from "@/components/modals/Settings/SettingsAppShell"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  useCreateMCPServer,
  useDeleteMCPServer,
  useMCPServersList,
  useStartMCPServerOAuth,
  useUpdateMCPServer,
} from "@/hooks/useMCPServers"
import { usePluginList } from "@/hooks/usePlugins"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"
import { bundleForApp, installForApp } from "@/lib/pluginSkills"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import {
  isDesktopExternalSignInPopup,
  openSignInPopup,
  requireSafeAuthorizationURL,
  severOpener,
  UnsafeAuthorizationURLError,
} from "@/lib/oauthNavigation"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  findOfficialMcpServer,
  forgetOfficialMcpRedirect,
  hasOfficialMcpKey,
  officialMcpAPIKey,
  type OfficialMcpApp,
  officialMcpAppStatus,
  officialMcpDeclaresAPIKey,
  officialMcpKeyConfig,
  officialMcpKeyProblem,
  officialMcpServerRequest,
  officialMcpServers,
  pendingOfficialMcpRedirect,
  rememberOfficialMcpRedirect,
} from "./officialMcpApps"

export type OfficialMcpApps = {
  apps: Accessor<NativeCatalogApp[]>
  /** The registry's connectors, once loaded. */
  catalog: Accessor<OfficialMcpApp[]>
  /** The person's servers that are this app (usually one). */
  serversFor: (app: OfficialMcpApp) => MCPServer[]
  status: (app: OfficialMcpApp) => SettingsAppStatus
  /** The person's server list is being fetched again. */
  refreshing: Accessor<boolean>
  /** Whether a sign-in for this app is starting. */
  connecting: (app: OfficialMcpApp) => boolean
  /** Whether a sign-in or a disconnect for this app is under way. */
  busy: (app: OfficialMcpApp) => boolean
  /**
   * Signs in: to `server` when given, else to the app's existing server, else
   * to a new one. Pass `popup` when the click that asked for it opened a
   * window already (a notification's, say). An API-key app has no sign-in:
   * this opens its manager asking for the key instead.
   */
  connect: (
    app: OfficialMcpApp,
    options?: { server?: MCPServer; popup?: Window | null }
  ) => Promise<void>
  setEnabled: (
    app: OfficialMcpApp,
    server: MCPServer,
    enabled: boolean
  ) => Promise<void>
  /** Removes the server, and with it Ditto's sign-in to the app. */
  disconnect: (app: OfficialMcpApp, server: MCPServer) => Promise<void>
  /** The person's server list failed to load or refresh. */
  isError: Accessor<boolean>
  /** The entries are not known yet: the server list has not loaded. */
  isPending: Accessor<boolean>
  retry: () => void
  /**
   * The manager of this API-key app is asking for a key: for a new
   * connection, or to replace the key of an existing one.
   */
  keyEntry: (app: OfficialMcpApp) => { replacing: boolean } | undefined
  /**
   * Saves a pasted key on the connection the key entry is for (a new server
   * when there is none) and connects it. Resolves whether it was saved. The
   * key is used for this request only: never stored, logged or tracked.
   */
  submitKey: (app: OfficialMcpApp, key: string) => Promise<boolean>
  closeKeyEntry: () => void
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
export function useOfficialMcpApps(options: {
  /** Opens the app's manager on the Connectors page. */
  onManage: (app: OfficialMcpApp) => void
}): OfficialMcpApps {
  const t = useT()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const serversQuery = useMCPServersList(true, {
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  })
  const catalogQuery = useBrandedConnectors()
  // These are the partner's app to the person, so the copy is the app's own.
  const createServer = useCreateMCPServer({ silent: true })
  const updateServer = useUpdateMCPServer({ silent: true })
  const deleteServer = useDeleteMCPServer({ silent: true })
  const startOAuth = useStartMCPServerOAuth()
  // What each app is doing right now: a sign-in starting or a disconnect.
  // Apps are independent, so each has its own entry. The guards read the map,
  // current at once; `busyVersion` is what drawing tracks (a signal write
  // shows only after the next flush).
  const busy = new Map<string, "connecting" | "disconnecting">()
  const [busyVersion, setBusyVersion] = createSignal(0)
  const setBusy = (
    appId: string,
    state: "connecting" | "disconnecting" | undefined
  ) => {
    if (state) busy.set(appId, state)
    else busy.delete(appId)
    setBusyVersion((v) => v + 1)
  }
  const isBusy = (appId: string) => {
    busyVersion()
    return busy.has(appId)
  }
  const isConnecting = (appId: string) => {
    busyVersion()
    return busy.get(appId) === "connecting"
  }
  // Skills a vendor bundles with its app (DITTO-1580). Optional: a failed or
  // missing list only hides the offer; connecting never waits on it.
  const plugins = usePluginList(() => ACCOUNT_PLUGIN_SCOPE)
  const [skillsReview, setSkillsReview] = createSignal<OfficialMcpApp>()
  // Which API-key app's manager is asking for a key, and for which of its
  // servers (none: a new connection). Never the key itself.
  const [keyEntry, setKeyEntry] = createSignal<{
    appId: string
    serverId?: string
  }>()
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

  // Watches the one server being signed in to. A sign-in again starts out
  // connected, so its status cannot say when it finished: refresh once when
  // the person comes back to this tab instead.
  const watch = (
    app: OfficialMcpApp,
    serverId: string,
    wasConnected: boolean
  ) => {
    stops.get(app.id)?.()
    if (wasConnected) {
      const refreshOnReturn = () => {
        stops.delete(app.id)
        void serversQuery.refetch()
      }
      window.addEventListener("focus", refreshOnReturn, { once: true })
      stops.set(app.id, () => {
        window.removeEventListener("focus", refreshOnReturn)
        stops.delete(app.id)
      })
      return
    }
    const stop = watchOAuthCompletion({
      refresh: () => serversQuery.refetch(),
      isComplete: () =>
        officialMcpAppStatus(
          servers().find((server) => server.id === serverId),
          app
        ) === "connected",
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
        officialMcpAppStatus(findOfficialMcpServer(app, servers()), app) ===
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

  const connect: OfficialMcpApps["connect"] = async (app, request = {}) => {
    if (busy.has(app.id)) {
      request.popup?.close()
      return
    }
    // Without the person's real list, an existing server looks absent and
    // connecting would add a duplicate.
    if (!request.server && !loaded()) {
      request.popup?.close()
      return
    }
    const existing = request.server ?? findOfficialMcpServer(app, servers())
    // A connector that declares API-key sign-in but whose key description
    // could not be read can be neither signed in to nor given a key here.
    if (officialMcpDeclaresAPIKey(app) && !officialMcpAPIKey(app)) {
      request.popup?.close()
      options.onManage(app)
      return
    }
    // An API-key app has no sign-in window: its manager asks for the key.
    // Saving a key also turns a disabled server back on.
    if (officialMcpAPIKey(app)) {
      request.popup?.close()
      setKeyEntry({ appId: app.id, serverId: existing?.id })
      options.onManage(app)
      return
    }
    // A server saved without OAuth cannot be signed in to, and signing in to
    // a disabled one would never finish; the app's manager is where either
    // can be turned on or removed.
    if (
      existing &&
      (existing.config.auth_type !== "oauth" || !existing.enabled)
    ) {
      request.popup?.close()
      options.onManage(app)
      return
    }
    // Open the window inside the click: popup blockers allow nothing later.
    const popup =
      request.popup === undefined
        ? (openSignInPopup("width=600,height=720", {
            useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
            onOpenFailed: () => {
              stops.get(app.id)?.()
              toast.error(
                t(
                  msg(
                    "Couldn't open your browser or sign-in window. Try again."
                  )
                )
              )
            },
          }) ?? undefined)
        : (request.popup ?? undefined)
    // Closing the window before the sign-in page loads is a cancel. Only a
    // browser that opened no window at all signs in using this tab.
    const cancelled = () =>
      Boolean(popup?.closed && !isDesktopExternalSignInPopup(popup))
    if (cancelled()) return
    // A caller's window may have been opened without this.
    severOpener(popup)
    setBusy(app.id, "connecting")
    const wasConnected = officialMcpAppStatus(existing, app) === "connected"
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
      if (cancelled()) return
      const authorizationURL = requireSafeAuthorizationURL(
        result.authorization_url
      )
      if (popup && !popup.closed) {
        popup.location.href = authorizationURL
        watch(app, server.id, wasConnected)
      } else if (!isDesktopExternalSignInPopup(popup)) {
        rememberOfficialMcpRedirect(app.id)
        window.location.assign(authorizationURL)
      }
    } catch (error) {
      // The mutation hooks already showed their errors; an unsafe sign-in
      // URL never reaches them (DITTO-3203).
      if (error instanceof UnsafeAuthorizationURLError)
        toast.error(
          t(
            msg(
              "This server's sign-in page isn't a secure https address, so Ditto didn't open it."
            )
          )
        )
      popup?.close()
    } finally {
      setBusy(app.id, undefined)
    }
  }

  const submitKey: OfficialMcpApps["submitKey"] = async (app, key) => {
    const spec = officialMcpAPIKey(app)
    const entry = keyEntry()
    if (!spec || entry?.appId !== app.id || busy.has(app.id)) return false
    if (officialMcpKeyProblem(spec, key)) return false
    // Without the person's real list, an existing connection looks absent
    // and saving would add a duplicate (as connect() refuses to).
    if (!entry.serverId && !loaded()) return false
    setBusy(app.id, "connecting")
    try {
      // The app's id only: the key never reaches analytics.
      track("apps", { action: "official_mcp_connect_key", app: app.id })
      // The key goes to the connection the form was opened for. If that one
      // was removed meanwhile, save nothing rather than another connection.
      const server = entry.serverId
        ? servers().find((each) => each.id === entry.serverId)
        : findOfficialMcpServer(app, servers())
      if (entry.serverId && !server) {
        // Nothing to retry against: close the form and say so.
        setKeyEntry(undefined)
        toast.error(
          t(
            msg(
              "That {{name}} connection was removed. Connect {{name}} again to add a key."
            ),
            { name: app.name }
          )
        )
        return false
      }
      if (server)
        await updateServer.mutate({
          id: server.id,
          request: {
            config: officialMcpKeyConfig(app, spec, key, server),
            enabled: true,
          },
        })
      else await createServer.mutate(officialMcpServerRequest(app, key))
      // The key is saved: a failed list refresh must not report it as lost.
      await serversQuery.refetch().catch(() => undefined)
      setKeyEntry(undefined)
      // Saved, not yet proven: the partner may still refuse the key, which
      // the connection's status then shows.
      toast.success(t(msg("{{name}} key saved"), { name: app.name }))
      return true
    } catch {
      // The mutation hooks already showed their errors.
      return false
    } finally {
      setBusy(app.id, undefined)
    }
  }

  const setEnabled: OfficialMcpApps["setEnabled"] = async (
    app,
    server,
    enabled
  ) => {
    try {
      track("apps", {
        action: enabled ? "official_mcp_enable" : "official_mcp_disable",
        app: app.id,
      })
      await updateServer.mutate({ id: server.id, request: { enabled } })
      toast.success(
        enabled
          ? t(msg("{{name}} is on"), { name: app.name })
          : t(msg("{{name}} is off"), { name: app.name })
      )
    } catch {
      // The mutation hook already showed the error.
    }
  }

  // Never alongside a sign-in to the same app: one would act on a server
  // the other is removing.
  const disconnect: OfficialMcpApps["disconnect"] = async (app, server) => {
    if (busy.has(app.id)) return
    setBusy(app.id, "disconnecting")
    try {
      track("apps", { action: "official_mcp_disconnect", app: app.id })
      stops.get(app.id)?.()
      if (keyEntry()?.serverId === server.id) setKeyEntry(undefined)
      await deleteServer.mutate(server.id)
      toast.success(t(msg("{{name}} disconnected"), { name: app.name }))
    } catch {
      // The mutation hook already showed the error.
    } finally {
      setBusy(app.id, undefined)
    }
  }

  const status = (app: OfficialMcpApp) =>
    officialMcpAppStatus(findOfficialMcpServer(app, servers()), app)

  const apps = createMemo<NativeCatalogApp[]>(() => {
    if (!loaded()) return []
    return catalog().map((app) => {
      const appStatus = status(app)
      const listed = queryData(plugins)
      const bundle = bundleForApp(app.id, listed?.bundles ?? [])
      return {
        slug: `mcp-${app.id}`,
        logoKey: app.id,
        logoUrl: brandedConnectorLogoURL(app),
        name: app.name,
        description: description(app),
        categories: app.categories,
        connected: appStatus === "connected",
        status: appStatus,
        connecting: isConnecting(app.id),
        onConnect:
          appStatus === "connected" ? undefined : () => void connect(app),
        onManage: () => options.onManage(app),
        // A chat "Connect" link for this app starts its sign-in (asks for its
        // key, for an API-key app) rather than opening its manager
        // (DITTO-2357).
        onLinkConnect:
          appStatus === "available" ? () => void connect(app) : undefined,
        skills: bundle
          ? {
              vendor: app.name,
              installed: !!installForApp(app.id, listed?.installs ?? []),
              onAdd: () => setSkillsReview(snapshot(app)),
            }
          : undefined,
      }
    })
  })

  return {
    apps,
    catalog: () => (loaded() ? catalog() : []),
    serversFor: (app) => officialMcpServers(app, servers()),
    status,
    refreshing: () => serversQuery.isFetching,
    connecting: (app) => isConnecting(app.id),
    busy: (app) => isBusy(app.id),
    connect,
    setEnabled,
    disconnect,
    isError: () => serversQuery.isError || catalogQuery.isError,
    isPending: () =>
      !loaded() && !serversQuery.isError && !catalogQuery.isError,
    retry: () => {
      void serversQuery.refetch()
      void catalogQuery.refetch()
    },
    keyEntry: (app) => {
      const entry = keyEntry()
      if (entry?.appId !== app.id) return undefined
      // "Replace" only when the server already sends a key.
      const spec = officialMcpAPIKey(app)
      const server = entry.serverId
        ? servers().find((each) => each.id === entry.serverId)
        : undefined
      return {
        replacing: !!spec && !!server && hasOfficialMcpKey(server, spec),
      }
    },
    submitKey,
    closeKeyEntry: () => setKeyEntry(undefined),
    skillsReview,
    closeSkillsReview: () => setSkillsReview(undefined),
  }
}
