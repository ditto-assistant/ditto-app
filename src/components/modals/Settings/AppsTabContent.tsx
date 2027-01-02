import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { deep, snapshot } from "solid-js"
import { queryData } from "@/lib/queryData"
import {
  AlertTriangle,
  AtSign,
  Check,
  ChevronDown,
  Copy,
  Download,
  FolderGit2,
  Github,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Server,
  Slack,
  Trash2,
  Unlink,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { GOOGLE_APP_ICONS, GOOGLE_APPS } from "@/components/apps/GoogleIcons"
import { AccountReach } from "@/components/apps/ConnectionReach"
import AppCatalog, { type NativeCatalogApp } from "@/components/apps/AppCatalog"
import { useOfficialMcpApps } from "@/components/apps/useOfficialMcpApps"
import BrandedConnectorDialog, {
  brandedConnectionId,
} from "@/components/apps/BrandedConnectorDialog"
import {
  clearConnectorManagerRequest,
  pendingConnectorManager,
} from "@/components/apps/connectorManagerRequest"
import { PluginBundleDialog } from "@/components/skills/PluginBundleDialog"
import {
  GoogleWorkspaceBundleDialog,
  useGoogleWorkspaceBundle,
} from "@/components/apps/GoogleWorkspaceBundle"
import {
  describeGoogleWorkspace,
  GOOGLE_SUPER_SLUG,
  GOOGLE_WORKSPACE_SLUGS,
  isGoogleWorkspaceConnected,
} from "@/components/apps/googleWorkspace"
import {
  CentralSpacePicker,
  namedReadSpaces,
  readsOnlyCentral,
  SlackReadScope,
  toggleReadSpace,
  useConfirmWideReads,
} from "./SlackReadScope"
import { BASE_URL } from "@/firebaseConfig"
import { copyTextToClipboard } from "@/lib/clipboard"
import { userAvatarSrc } from "@/lib/userAvatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { GitHubLinkedAccounts } from "@/components/modals/Settings/GitHubLinkedAccounts"
import {
  ObsidianAppDialog,
  ObsidianGlyph,
} from "@/components/modals/Settings/ObsidianAppDialog"
import {
  listObsidianConnections,
  type ObsidianConnection,
} from "@/api/obsidian"
import {
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_WRITE_TOOLS,
  FLAG_OBSIDIAN,
  FLAG_PLAID_LOCAL_FIRST,
  FLAG_X_LOCAL_AUTH,
} from "@/api/features"
import { listOlderGoogleUses, olderGoogleInUse } from "@/api/googleMove"
import { PlaidLocalPanel } from "./PlaidLocalPanel"
import { plaidLocalClient, type PlaidLocalStatus } from "@/lib/plaidLocal"
import { SiInstagram, SiTwitter } from "@/lib/brand-icons"
import {
  instagramLocalAuthClient,
  type InstagramLocalStatus,
} from "@/lib/instagramLocalAuth"
import { InstagramLocalAuthPanel } from "./InstagramLocalAuthPanel"
import {
  xLocalAuthClient,
  type XLocalStatus,
  xPlaceholderAccountId,
} from "@/lib/xLocalAuth"
import { XLocalAuthPanel } from "./XLocalAuthPanel"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useDisconnectAllGoogleAccounts,
  useGoogleStatus,
} from "@/hooks/useGoogleApps"
import {
  useGitHubOAuth,
  useGitHubRepos,
  useGitHubStatus,
} from "@/hooks/useGitHub"
import { useGitHubToolPreferences } from "@/hooks/useGitHubToolPreferences"
import {
  useSlackOAuth,
  useSlackStatus,
  useUpdateSlackInstall,
} from "@/hooks/useSlack"
import { useDiscordOAuth, useDiscordStatus } from "@/hooks/useDiscord"
import { useBittensorDiscordConnections } from "@/hooks/useBittensorDiscord"
import { Radio } from "lucide-solid"
import { DiscordBYOBPanel } from "./DiscordBYOBPanel"

const LazyBittensorDiscordDialog = lazy(() =>
  import("./BittensorDiscordDialog").then((m) => ({
    default: m.BittensorDiscordDialog,
  }))
)
import { msg, Plural, T, useT, Var } from "@/i18n"
import type { GoogleAccount } from "@/api/apps"
import { FLAG_APP_PAGE_URLS } from "@/api/features"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useFeature, useFeatures } from "@/hooks/useFeatures"
import { type ChatApp, ChatAppDialog, chatAppStatus } from "./ChatAppDialog"
import { GoogleWorkspacePanel } from "./GoogleWorkspacePanel"
import {
  SettingsAppDialog,
  SettingsAppSection,
  type SettingsAppStatus,
} from "./SettingsAppShell"
import { useChatApps } from "./useChatApps"
import { showChat } from "@/components/files/cardSurfaceState"
import { setSidebarDrill } from "@/components/shell/agentPane"
import { setLocalSelection } from "@/desktop/local-chat-state"
import { requestNewChat } from "@/hooks/useHomeScreen"
import {
  appDetailRouteState,
  canonicalAppDetailSlug,
  internalNativeAppIdFromSlug,
  setAppDetailRouteState,
} from "@/lib/appPageRoutes"
import { track } from "@/lib/analytics"
import {
  clearSettingsAppRequest,
  pendingSettingsApp,
  type SettingsAppRequest,
} from "@/lib/settingsAppRequest"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import { knowledgeGraphLabel } from "@/api/accessibleKnowledgeGraphs"
import { autoRunWithin } from "@/api/automations"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import { useAutomationTools } from "@/hooks/useAutomations"
import type { GitHubRepo } from "@/api/github"
import type { SlackInstall, SlackInstallSettings } from "@/api/slack"
import type { DiscordInstall } from "@/api/discord"
import type { JSX } from "@solidjs/web"

// Components, not elements: the connector list is rebuilt each time a status
// check settles, and an element in it would be a new icon in every row.
const BittensorDiscordIcon = () => (
  <AppRowIcon icon={<Radio class="h-4 w-4 text-cyan-500" />} />
)
const GoogleWorkspaceIcon = () => <AppRowIcon icon={<GoogleWorkspaceGlyph />} />
const YouTubeIcon = () => <AppRowIcon icon={<YouTubeGlyph />} />
const PlaidLocalIcon = () => <AppRowIcon icon={<Lock class="h-4 w-4" />} />
const XIcon = () => <AppRowIcon icon={<SiTwitter class="h-4 w-4" />} />
const InstagramIcon = () => (
  <AppRowIcon icon={<SiInstagram class="h-4 w-4" />} />
)

const AppsTabContent: Component<{ showTitle?: boolean }> = (props) => {
  const t = useT()
  const features = useFeatures()
  const appPageUrlsEnabled = useFeature(FLAG_APP_PAGE_URLS)
  // An inline JSX conditional creates a memo when catalog queries read the
  // prop from an effect callback, where there is no owner for that memo.
  const catalogRouteAppId = () =>
    appPageUrlsEnabled()
      ? (appDetailRouteState()?.appId ?? undefined)
      : undefined
  const chat = useChatApps()
  const githubStatus = useGitHubStatus()
  const googleStatus = useGoogleStatus()
  const bittensorDiscordQuery = useBittensorDiscordConnections()
  const bittensorDiscordData = useRetainedQueryData(bittensorDiscordQuery)
  const bittensorDiscordConnections = createMemo(
    () => bittensorDiscordData()?.connections ?? []
  )
  const bittensorDiscordActiveCount = createMemo(
    () =>
      bittensorDiscordConnections().filter((c) => c.status === "active").length
  )
  const bittensorDiscordStatus = (): SettingsAppStatus => {
    if (bittensorDiscordQuery.isError) return "attention"
    if (bittensorDiscordConnections().some((c) => Boolean(c.lastError)))
      return "attention"
    return bittensorDiscordActiveCount() > 0 ? "connected" : "available"
  }
  const bittensorDiscordSummary = (): string => {
    if (bittensorDiscordQuery.isError)
      return t(msg("Ditto couldn't check this connection. Open to retry."))
    const active = bittensorDiscordConnections().filter(
      (c) => c.status === "active"
    )
    if (active.length > 0) {
      const labels = active.map((c) => `SN${c.netuid}`).join(", ")
      return t(msg("Live on {{subnets}} · Signed gateway webhooks"), {
        subnets: labels,
      })
    }
    const pending = bittensorDiscordConnections().filter(
      (c) => c.status === "pending_challenge"
    )
    if (pending.length > 0) {
      return t(msg("Finish Finney remark verification for SN{{netuid}}."), {
        netuid: String(pending[0].netuid),
      })
    }
    return t(
      msg(
        "Connect a Ditto agent to your official Bittensor Discord subnet channel via the OpenTensor Gateway."
      )
    )
  }
  const youtube = useGoogleOAuth("youtube")
  const publishYouTube = useGoogleOAuth("youtube-publish")

  // Which app's dialog is open. Chat apps are keyed by provider id; the two
  // first-party integrations get reserved ids that no connector can collide
  // with (the catalog never advertises a bare "github"/"google" connector).
  const [openAppId, setOpenAppIdRaw] = createSignal<string | null>(null)
  let syncedRouteWhileEnabled = false
  const setOpenAppId = (
    next: string | null | ((current: string | null) => string | null)
  ) => {
    const resolved = typeof next === "function" ? next(openAppId()) : next
    setOpenAppIdRaw(resolved)
    if (appPageUrlsEnabled()) {
      if (resolved) syncedRouteWhileEnabled = true
      setAppDetailRouteState(
        resolved
          ? { appId: canonicalAppDetailSlug(resolved), connectionId: null }
          : null
      )
    }
  }
  const openChatApp = createMemo(
    () => chat.apps().find((app) => app.id === openAppId()) ?? null
  )
  // An in-chat card can ask for one app at one section (ui_action
  // "apps.discord-bot"). Take the request once; closing the dialog drops the
  // section so reopening the app later starts from its usual view.
  const [openSection, setOpenSection] =
    createSignal<SettingsAppRequest["section"]>()
  // The app list can still be loading when the request arrives, so it is
  // taken once the app is there; leaving the tab drops it unopened.
  createEffect(
    () => {
      const request = pendingSettingsApp()
      const found =
        !!request &&
        (request.appId === BITTENSOR_DISCORD_APP_ID ||
          chat.apps().some((a) => a.id === request.appId))
      return found ? request : undefined
    },
    (request) => {
      if (!request) return
      clearSettingsAppRequest()
      setOpenSection(request.section)
      setOpenAppId(request.appId)
    }
  )
  onCleanup(clearSettingsAppRequest)

  const githubStatusData = useRetainedQueryData(githubStatus)
  const githubConnected = (): boolean => !!githubStatusData()?.connected
  const githubNeedsAuth = (): boolean =>
    !!githubStatusData()?.reauthorizationRequired
  const githubAppStatus = (): SettingsAppStatus => {
    if (githubNeedsAuth()) return "attention"
    return githubConnected() ? "connected" : "available"
  }
  const githubSummary = (): string => {
    if (githubStatus.isError)
      return t(msg("Ditto couldn't check this connection. Open to retry."))
    if (githubNeedsAuth())
      return t(msg("Reconnect to keep Ditto Code working."))
    const login = githubStatusData()?.connection?.githubLogin ?? ""
    if (login) return t(msg("Signed in as {{login}}"), { login })
    return t(msg("Let Ditto Code clone and work on your repositories."))
  }

  // Retained + keyed: a background Google-status refresh must not blank the
  // account rows or remount them (#2623/#2628).
  const googleStatusData = useRetainedQueryData(googleStatus)
  const [retainedGoogleAccounts, setRetainedGoogleAccounts] = createStore<
    GoogleAccount[]
  >([])
  createEffect(
    () => deep(googleStatusData()?.accounts ?? []),
    (accounts) => {
      setRetainedGoogleAccounts(reconcile([...accounts], (item) => item.id))
    }
  )
  const googleAccounts = (): GoogleAccount[] => retainedGoogleAccounts
  const youtubeAccounts = createMemo(() =>
    googleAccounts().filter((a) => a.youtubeAnalytics)
  )
  const youtubeStatus = (): "attention" | "connected" | "available" =>
    googleStatus.isError
      ? "attention"
      : youtubeAccounts().length
        ? "connected"
        : "available"
  const workspace = useGoogleWorkspaceBundle()
  const obsidianEnabled = useFeature(FLAG_OBSIDIAN)
  const plaidLocalEnabled = useFeature(FLAG_PLAID_LOCAL_FIRST)
  const [plaidLocalStatus, setPlaidLocalStatus] =
    createSignal<PlaidLocalStatus | null>(null)
  const [plaidLocalLoadError, setPlaidLocalLoadError] = createSignal(false)
  const [plaidHasOrphanLocalData, setPlaidHasOrphanLocalData] =
    createSignal(false)
  const [plaidOrphanChecked, setPlaidOrphanChecked] = createSignal(false)
  let plaidFetchGeneration = 0
  const refreshPlaidLocalStatus = async () => {
    const gen = ++plaidFetchGeneration
    if (!plaidLocalEnabled()) {
      setPlaidLocalStatus(null)
      setPlaidLocalLoadError(false)
      return
    }
    try {
      const res = await plaidLocalClient.status({ flagEnabled: true })
      if (gen !== plaidFetchGeneration || !plaidLocalEnabled()) return
      if (res.ok) {
        setPlaidLocalStatus(res.value)
        setPlaidLocalLoadError(false)
      } else {
        setPlaidLocalStatus(null)
        setPlaidLocalLoadError(true)
      }
    } catch {
      if (gen === plaidFetchGeneration && plaidLocalEnabled()) {
        setPlaidLocalStatus(null)
        setPlaidLocalLoadError(true)
      }
    }
  }
  createEffect(plaidLocalEnabled, (enabled) => {
    if (enabled) {
      setPlaidHasOrphanLocalData(false)
      setPlaidOrphanChecked(true)
      void refreshPlaidLocalStatus()
    } else {
      const gen = ++plaidFetchGeneration
      setPlaidLocalStatus(null)
      setPlaidLocalLoadError(false)
      setPlaidOrphanChecked(false)
      void plaidLocalClient.hasLocalData().then((hasData) => {
        if (gen !== plaidFetchGeneration || plaidLocalEnabled()) return
        setPlaidHasOrphanLocalData(hasData)
        setPlaidOrphanChecked(true)
        if (!hasData) {
          setOpenAppId((current) =>
            current === PLAID_LOCAL_APP_ID ? null : current
          )
        }
      })
    }
  })
  const xLocalAuthEnabled = useFeature(FLAG_X_LOCAL_AUTH)
  const [xLocalStatus, setXLocalStatus] = createSignal<XLocalStatus | null>(
    null
  )
  createEffect(xLocalAuthEnabled, (enabled) => {
    if (!enabled) {
      setXLocalStatus(null)
      return
    }
    let active = true
    void xLocalAuthClient.status().then((res) => {
      if (active && res.ok) setXLocalStatus(res.value)
    })
    return () => {
      active = false
    }
  })
  const instagramLocalAuthEnabled = useFeature(FLAG_INSTAGRAM_LOCAL_AUTH)
  const instagramWriteToolsEnabled = useFeature(FLAG_INSTAGRAM_WRITE_TOOLS)
  const instagramSchedulerEnabled = createMemo(
    () => instagramLocalAuthEnabled() && instagramWriteToolsEnabled()
  )
  const [instagramLocalStatus, setInstagramLocalStatus] =
    createSignal<InstagramLocalStatus | null>(null)
  const [instagramLocalLoadError, setInstagramLocalLoadError] =
    createSignal(false)
  const [instagramHasOrphanScheduled, setInstagramHasOrphanScheduled] =
    createSignal(false)
  createEffect(
    () => ({
      authEnabled: instagramLocalAuthEnabled(),
      schedulerEnabled: instagramSchedulerEnabled(),
    }),
    ({ authEnabled, schedulerEnabled }) => {
      let active = true
      if (!schedulerEnabled) {
        const listScheduled = window.dittoDesktop?.instagramWrite?.listScheduled
        if (listScheduled) {
          void listScheduled()
            .then((res) => {
              if (!active) return
              const activePosts = res.ok
                ? res.posts.filter(
                    (p) =>
                      p.status === "scheduled" ||
                      p.status === "publishing" ||
                      p.status === "uncertain" ||
                      p.status === "missed" ||
                      p.status === "failed"
                  )
                : []
              setInstagramHasOrphanScheduled(activePosts.length > 0)
            })
            .catch(() => {
              if (active) setInstagramHasOrphanScheduled(false)
            })
        } else {
          setInstagramHasOrphanScheduled(false)
        }
      } else {
        setInstagramHasOrphanScheduled(false)
      }

      if (!authEnabled) {
        setInstagramLocalStatus(null)
        setInstagramLocalLoadError(false)
        return () => {
          active = false
        }
      }
      setInstagramLocalLoadError(false)
      void instagramLocalAuthClient
        .status()
        .then((res) => {
          if (!active) return
          if (res.ok) {
            setInstagramLocalStatus(res.value)
            setInstagramLocalLoadError(false)
          } else {
            setInstagramLocalStatus(null)
            setInstagramLocalLoadError(true)
          }
        })
        .catch(() => {
          if (!active) return
          setInstagramLocalStatus(null)
          setInstagramLocalLoadError(true)
        })
      return () => {
        active = false
      }
    }
  )
  const [obsidianConnections, setObsidianConnections] = createSignal<
    ObsidianConnection[]
  >([])
  const [obsidianLoading, setObsidianLoading] = createSignal(false)
  const [obsidianLoadError, setObsidianLoadError] = createSignal(false)
  let obsidianFetchGeneration = 0
  const refreshObsidianConnections = async () => {
    const gen = ++obsidianFetchGeneration
    if (!obsidianEnabled()) {
      setObsidianConnections([])
      setObsidianLoadError(false)
      return
    }
    setObsidianLoading(true)
    try {
      const res = await listObsidianConnections()
      if (gen !== obsidianFetchGeneration || !obsidianEnabled()) return
      if (res.ok) {
        setObsidianConnections(res.ok)
        setObsidianLoadError(false)
      } else {
        setObsidianLoadError(true)
      }
    } catch {
      if (gen === obsidianFetchGeneration && obsidianEnabled()) {
        setObsidianLoadError(true)
      }
    } finally {
      if (gen === obsidianFetchGeneration) setObsidianLoading(false)
    }
  }
  createEffect(obsidianEnabled, (enabled) => {
    if (enabled) void refreshObsidianConnections()
    else {
      obsidianFetchGeneration++
      setObsidianConnections([])
      setObsidianLoadError(false)
      setObsidianLoading(false)
    }
  })
  // The Google service whose account manager is open from the bundle dialog.
  const [reviewedGoogleSlug, setReviewedGoogleSlug] = createSignal("")
  const reviewedGoogleApp = createMemo(() =>
    workspace.summary().apps.find((app) => app.slug === reviewedGoogleSlug())
  )
  const reviewGoogleService = (slug: string) => {
    if (appPageUrlsEnabled()) {
      // The catalog opens the manager from the service's own route.
      syncedRouteWhileEnabled = true
      setOpenAppIdRaw(null)
      setReviewedGoogleSlug("")
      setAppDetailRouteState({
        appId: canonicalAppDetailSlug(slug),
        connectionId: null,
      })
      return
    }
    setOpenAppId(null)
    setReviewedGoogleSlug(slug)
  }
  const workspaceStatus = (): SettingsAppStatus => {
    if (workspace.summary().needsAttention) return "attention"
    return isGoogleWorkspaceConnected(workspace.summary())
      ? "connected"
      : "available"
  }
  const workspaceSummary = (): string =>
    describeGoogleWorkspace(workspace.summary(), t, {
      isError: workspace.isError(),
      firstAccounts: googleAccounts().map((account) => account.email),
    })
  const disconnectAllGoogleAccounts = useDisconnectAllGoogleAccounts()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()
  // After a Google app connects through the catalog, offer to retire the
  // legacy Workspace connection, unless a workflow or an agent still uses it.
  const recommendLegacyGoogleDisconnect = async () => {
    const accounts = googleAccounts().filter((a) => !a.youtubeAnalytics)
    const uid = user()?.uid
    if (accounts.length === 0 || !uid) return
    // Removing a connection that a workflow or an agent still names would stop
    // it. The Google dialog lists them, each with its own move.
    const found = await listOlderGoogleUses(uid)
    if (found.err || olderGoogleInUse(found.ok)) return

    showConfirmationDialog({
      title: t(
        accounts.length === 1
          ? msg("Disconnect your old Google Workspace connection?")
          : msg("Disconnect your old Google Workspace connections?")
      ),
      content: () => (
        <div class="space-y-2 text-sm text-muted-foreground">
          <p>
            <T>
              Your Google app is now connected through Apps. To avoid duplicate
              tools and account confusion, we recommend removing the old
              connection.
            </T>
          </p>
          <p>
            <Plural
              n={accounts.length}
              one="This will disconnect your legacy Google Workspace account."
              other="This will disconnect all {n} legacy Google Workspace accounts."
            />{" "}
            <T>
              It won&apos;t affect the Google app account you just connected.
            </T>
          </p>
        </div>
      ),
      confirmLabel: t(
        accounts.length === 1
          ? msg("Disconnect old connection")
          : msg("Disconnect old connections")
      ),
      cancelLabel: t(msg("Keep both")),
      variant: "destructive",
      onConfirm: () => {
        track("apps", {
          action: "disconnect_legacy_google_after_composio",
          count: accounts.length,
        })
        disconnectAllGoogleAccounts.mutate(
          accounts.map((account) => account.id)
        )
      },
    })
  }
  const googleServiceCount = createMemo(() => {
    const s = googleStatusData()
    if (!s) return 0
    return GOOGLE_APPS.filter((app) => s[app.settingsKey] === true).length
  })
  const googleSummary = (): string => {
    if (googleStatus.isError)
      return t(msg("Ditto couldn't check this connection. Open to retry."))
    const accounts = googleAccounts().length
    if (accounts === 0)
      return t(msg("Gmail, Calendar, Docs, Sheets, and Drive tools."))
    const services = googleServiceCount()
    const accountPart =
      accounts === 1
        ? t(msg("1 account"))
        : t(msg("{{count}} accounts"), { count: accounts })
    const servicePart =
      services === 1
        ? t(msg("1 service on"))
        : t(msg("{{count}} services on"), { count: services })
    return `${accountPart} · ${servicePart}`
  }

  const hasFirstGoogle = () =>
    googleAccounts().length > 0 || googleStatus.isError
  const googleRowStatus = (): SettingsAppStatus => {
    const status = workspaceStatus()
    if (status === "attention" || googleStatus.isError) return "attention"
    return googleAccounts().length > 0 ? "connected" : status
  }
  const googleRowSummary = (): string =>
    hasFirstGoogle() && workspaceStatus() === "available"
      ? googleSummary()
      : workspaceSummary()

  // A branded connector's manager is keyed by its catalog slug, `mcp-<id>`,
  // which no chat app or reserved id can collide with.
  const officialMcp = useOfficialMcpApps({
    onManage: (app) => setOpenAppId(brandedAppId(app.id)),
  })
  const openBrandedApp = createMemo(() =>
    officialMcp.catalog().find((app) => brandedAppId(app.id) === openAppId())
  )
  // Another page asked for a connector's manager (an MCP reconnect link, a
  // partner's URL added by hand): open it once the catalog is in, and start
  // the sign-in the person already clicked for in the window it opened.
  // A failed load keeps the request for the retry, and a list still
  // refreshing (a server just added) keeps it until the server can be there.
  createEffect(
    () => {
      const request = pendingConnectorManager()
      if (!request || officialMcp.isPending() || officialMcp.isError())
        return undefined
      const app = officialMcp
        .catalog()
        .find((each) => each.id === request.connectorId)
      const server = app
        ? officialMcp
            .serversFor(app)
            .find((each) => each.id === request.serverId)
        : undefined
      if (app && request.serverId && !server && officialMcp.refreshing())
        return undefined
      return { request, app, server }
    },
    (ready) => {
      if (!ready) return
      const { request, app, server } = ready
      clearConnectorManagerRequest()
      if (!app) {
        request.popup?.close()
        return
      }
      setOpenAppId(brandedAppId(app.id))
      if (request.popup !== undefined) {
        if (server)
          void officialMcp.connect(app, { server, popup: request.popup })
        else request.popup?.close()
        return
      }
      if (!server) return
      requestAnimationFrame(() =>
        document
          .getElementById(brandedConnectionId(server.id))
          ?.querySelector<HTMLButtonElement>(
            "button[data-branded-sign-in]:not([disabled])"
          )
          ?.focus()
      )
    }
  )
  const nativeApps = createMemo<NativeCatalogApp[]>(() => {
    const apps: NativeCatalogApp[] = chat.apps().map((app) => ({
      slug: app.id,
      name: app.name,
      description: chatAppSummary(app, t),
      categories: ["Communication"],
      logoKey: app.logoKey,
      connected: app.connected,
      status: chatAppStatus(app),
      onManage: () => {
        if (
          app.id === "googlemessages" &&
          (!app.connected || app.connection?.desktopOnly) &&
          typeof window !== "undefined" &&
          window.dittoDesktop?.channels
        ) {
          setAppDetailRouteState(null)
          setSidebarDrill({ kind: "app", provider: "googlemessages" })
          showChat()
          requestNewChat()
          setLocalSelection({ service: "googlemessages" })
          return
        }
        setOpenAppId(app.id)
      },
    }))
    // Unknown initial status is not evidence of a disconnected account.
    apps.push({
      slug: BITTENSOR_DISCORD_APP_ID,
      recommendationSlugs: ["bittensor-discord", "bittensor"],
      name: "Bittensor Subnet Discord",
      description: bittensorDiscordSummary(),
      categories: ["Communication", "Developer tools"],
      icon: BittensorDiscordIcon,
      connected: bittensorDiscordActiveCount() > 0,
      status: bittensorDiscordStatus(),
      onManage: () => setOpenAppId(BITTENSOR_DISCORD_APP_ID),
    })
    if (githubStatusData() !== undefined)
      apps.push({
        slug: GITHUB_APP_ID,
        recommendationSlugs: ["github"],
        name: "GitHub",
        description: githubSummary(),
        categories: ["Developer tools"],
        logoKey: "github",
        connected: githubConnected(),
        status: githubAppStatus(),
        onManage: () => setOpenAppId(GITHUB_APP_ID),
      })
    // One row for Google, however it is connected. Ditto's first connection
    // stays reachable from it, also while its status is unavailable.
    if (!workspace.isPending() || hasFirstGoogle())
      apps.push({
        slug: GOOGLE_WORKSPACE_APP_ID,
        recommendationSlugs: [
          ...new Set([
            ...workspace.summary().connectedSlugs,
            ...GOOGLE_APPS.filter(
              (app) => googleStatusData()?.[app.settingsKey] === true
            ).map((app) => (app.id === "gmail" ? "gmail" : `google${app.id}`)),
          ]),
        ],
        name: "Google",
        description: googleRowSummary(),
        categories: ["Productivity", "Communication"],
        icon: GoogleWorkspaceIcon,
        connected:
          isGoogleWorkspaceConnected(workspace.summary()) ||
          googleAccounts().length > 0,
        status: googleRowStatus(),
        groupsServices: true,
        foldedSlugs: GOOGLE_WORKSPACE_SLUGS,
        sameAsSlug: GOOGLE_SUPER_SLUG,
        onManage: () => setOpenAppId(GOOGLE_WORKSPACE_APP_ID),
      })
    if (googleStatusData()?.youtubeAvailable || youtubeAccounts().length > 0)
      apps.push({
        slug: "youtube-analytics",
        name: "YouTube Analytics",
        description: t(
          msg(
            "Read YouTube reports and optionally upload, edit and schedule videos."
          )
        ),
        categories: ["Social media"],
        icon: YouTubeIcon,
        connected: youtubeAccounts().length > 0,
        status: youtubeStatus(),
        onManage: () => setOpenAppId("youtube-analytics"),
      })
    if (obsidianEnabled()) {
      const conns = obsidianConnections()
      const hasError =
        obsidianLoadError() ||
        conns.some((c) => c.status === "error" || c.status === "needs_reauth")
      apps.push({
        slug: "obsidian",
        name: "Obsidian",
        description: obsidianLoadError()
          ? t(msg("Could not check Obsidian cloud connections. Open to retry."))
          : conns.length > 0
            ? t(msg("{{count}} cloud vault(s) connected"), {
                count: String(conns.length),
              })
            : t(
                msg(
                  "Headless Sync cloud vaults and local Ditto Desktop Obsidian CLI."
                )
              ),
        categories: ["Productivity"],
        icon: ObsidianGlyph,
        connected: conns.length > 0,
        status: hasError
          ? "attention"
          : conns.length > 0
            ? "connected"
            : "available",
        onManage: () => setOpenAppId("obsidian"),
      })
    }
    if (plaidLocalEnabled() || plaidHasOrphanLocalData()) {
      const plaid = plaidLocalStatus()
      const loadFailed = plaidLocalLoadError()
      const orphanTeardown = !plaidLocalEnabled() && plaidHasOrphanLocalData()
      apps.push({
        slug: PLAID_LOCAL_APP_ID,
        name: "Plaid (Local)",
        description: orphanTeardown
          ? t(
              msg(
                "Local bank data is still stored on this device. Open to disconnect and delete."
              )
            )
          : loadFailed
            ? t(msg("Could not check local Plaid connection. Open to retry."))
            : plaid?.connected
              ? t(
                  msg(
                    "{{accounts}} account(s) · {{tx}} cached transaction(s) · Data stays on this device"
                  ),
                  {
                    accounts: String(plaid.cachedAccountCount),
                    tx: String(plaid.cachedTransactionCount),
                  }
                )
              : t(
                  msg(
                    "Read-only bank accounts and transactions. Data stays on this device."
                  )
                ),
        categories: ["Finance"],
        icon: PlaidLocalIcon,
        connected: Boolean(plaid?.connected) || orphanTeardown,
        status:
          orphanTeardown || loadFailed || plaid?.lastSyncErrorCode
            ? "attention"
            : plaid?.connected
              ? "connected"
              : "available",
        onManage: () => setOpenAppId(PLAID_LOCAL_APP_ID),
      })
    }
    if (xLocalAuthEnabled()) {
      const xState = xLocalStatus()
      const xPlaceholderId = xState?.account
        ? xPlaceholderAccountId(xState.account.username)
        : null
      apps.push({
        slug: X_LOCAL_APP_ID,
        name: "X",
        description:
          xState?.connected && xState.account
            ? xPlaceholderId !== null
              ? t(msg("Connected locally as X account ID {{id}}"), {
                  id: xPlaceholderId,
                })
              : t(msg("Connected locally as @{{username}}"), {
                  username: xState.account.username,
                })
            : t(
                msg(
                  "Connect your X account locally in device Keychain (never stored on Ditto servers)."
                )
              ),
        categories: ["Communication"],
        icon: XIcon,
        connected: Boolean(xState?.connected),
        status: xState?.connected ? "connected" : "available",
        onManage: () => setOpenAppId(X_LOCAL_APP_ID),
      })
    }
    if (instagramLocalAuthEnabled() || instagramHasOrphanScheduled()) {
      const igState = instagramLocalStatus()
      const loadFailed = instagramLocalLoadError()
      const pausedScheduled =
        !instagramSchedulerEnabled() && instagramHasOrphanScheduled()
      apps.push({
        slug: INSTAGRAM_LOCAL_APP_ID,
        name: "Instagram",
        description: pausedScheduled
          ? t(
              msg(
                "Scheduled Instagram posts are paused while disabled. Open to view or cancel."
              )
            )
          : loadFailed
            ? t(
                msg(
                  "Could not check local Instagram connection. Open to retry."
                )
              )
            : igState?.connected && igState.account
              ? t(msg("Connected locally as @{{username}}"), {
                  username: igState.account.username,
                })
              : t(
                  msg(
                    "Connect Instagram inside Ditto Desktop's local Chrome profile to post and schedule (credentials stay in browser)."
                  )
                ),
        categories: ["Communication"],
        icon: InstagramIcon,
        connected: Boolean(igState?.connected),
        status:
          pausedScheduled || loadFailed
            ? "attention"
            : igState?.connected
              ? "connected"
              : "available",
        onManage: () => setOpenAppId(INSTAGRAM_LOCAL_APP_ID),
      })
    }
    apps.push(...officialMcp.apps())
    return apps
  })

  // Hydrate native/chat/branded app dialogs from `/settings/apps/:appId`
  // (or `/apps/:appId`) when FLAG_APP_PAGE_URLS is enabled.
  createEffect(
    () => ({
      enabled: appPageUrlsEnabled(),
      route: appDetailRouteState(),
      featuresPending: features.isPending,
      chatApps: chat.apps(),
      githubReady: githubStatusData() !== undefined || githubStatus.isError,
      workspacePending: workspace.isPending(),
      youtubeReady:
        !!googleStatusData()?.youtubeAvailable ||
        youtubeAccounts().length > 0 ||
        googleStatus.isError,
      googleReady: googleAccounts().length > 0 || googleStatus.isError,
      googleSettled:
        !googleStatus.isPending && googleStatusData() !== undefined,
      obsidianOn: obsidianEnabled(),
      plaidAvailable: plaidLocalEnabled() || plaidHasOrphanLocalData(),
      plaidSettled: plaidLocalEnabled() || plaidOrphanChecked(),
      branded: officialMcp.catalog(),
    }),
    ({
      enabled,
      route,
      featuresPending,
      chatApps,
      githubReady,
      workspacePending,
      googleReady,
      youtubeReady,
      googleSettled,
      obsidianOn,
      plaidAvailable,
      plaidSettled,
      branded,
    }) => {
      if (!enabled) {
        syncedRouteWhileEnabled = false
        return
      }
      if (!route) {
        if (syncedRouteWhileEnabled) {
          setOpenAppIdRaw(null)
        }
        return
      }
      syncedRouteWhileEnabled = true
      const slug = route.appId.trim().toLowerCase()
      if (!slug) {
        setOpenAppIdRaw(null)
        return
      }
      const builtIn = internalNativeAppIdFromSlug(slug)
      if (builtIn === GITHUB_APP_ID) {
        if (githubReady) setOpenAppIdRaw(GITHUB_APP_ID)
        return
      }
      if (builtIn === BITTENSOR_DISCORD_APP_ID) {
        setOpenAppIdRaw(BITTENSOR_DISCORD_APP_ID)
        return
      }
      if (builtIn === GOOGLE_WORKSPACE_APP_ID) {
        if (!workspacePending || googleReady)
          setOpenAppIdRaw(GOOGLE_WORKSPACE_APP_ID)
        return
      }
      if (builtIn === "youtube-analytics") {
        if (youtubeReady) setOpenAppIdRaw(builtIn)
        else if (googleSettled) {
          setOpenAppIdRaw(null)
          setAppDetailRouteState(null)
        }
        return
      }
      if (builtIn === GOOGLE_APP_ID) {
        if (googleReady) {
          setOpenAppIdRaw(GOOGLE_APP_ID)
        } else if (googleSettled) {
          setOpenAppIdRaw(null)
          setAppDetailRouteState(null)
        }
        return
      }
      if (builtIn === "obsidian") {
        if (obsidianOn) {
          setOpenAppIdRaw("obsidian")
        } else if (!featuresPending) {
          setOpenAppIdRaw(null)
          setAppDetailRouteState(null)
        }
        return
      }
      if (builtIn === PLAID_LOCAL_APP_ID) {
        if (plaidAvailable) {
          setOpenAppIdRaw(PLAID_LOCAL_APP_ID)
        } else if (!featuresPending && plaidSettled) {
          setOpenAppIdRaw(null)
          setAppDetailRouteState(null)
        }
        return
      }
      const matchedChat = chatApps.find((app) => app.id.toLowerCase() === slug)
      if (matchedChat) {
        setOpenAppIdRaw(matchedChat.id)
        return
      }
      const matchedBranded = branded.find(
        (app) =>
          brandedAppId(app.id).toLowerCase() === slug ||
          app.id.toLowerCase() === slug
      )
      if (matchedBranded) {
        setOpenAppIdRaw(brandedAppId(matchedBranded.id))
        return
      }
      setOpenAppIdRaw(null)
    }
  )

  return (
    <SettingsPage class="settings-apps-content">
      <SettingsIntro
        headingLevel={1}
        title={props.showTitle === false ? undefined : <T>Connectors</T>}
        class="directory-intro"
      />

      <Show
        when={
          chat.error() ||
          githubStatus.isError ||
          googleStatus.isError ||
          workspace.isError() ||
          officialMcp.isError()
        }
      >
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
          role="alert"
        >
          <p class="text-sm text-muted-foreground">
            <T>
              Some connection statuses couldn't be refreshed. Your last loaded
              connections are still available.
            </T>
          </p>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            onClick={() => {
              if (chat.error()) chat.retryLists()
              if (githubStatus.isError) void githubStatus.refetch()
              if (googleStatus.isError) void googleStatus.refetch()
              if (workspace.isError()) workspace.refetch()
              if (officialMcp.isError()) officialMcp.retry()
            }}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>

      <AppCatalog
        connectionDirectory
        nativeApps={nativeApps()}
        onManageChatApp={setOpenAppId}
        openNativeAppId={openAppId() ?? undefined}
        manageApp={reviewedGoogleApp()}
        onCloseManageApp={() => setReviewedGoogleSlug("")}
        onCloseNativeApp={() => setOpenAppId(null)}
        routeAppId={catalogRouteAppId()}
        onOpenRouteApp={
          appPageUrlsEnabled()
            ? (appId) =>
                setAppDetailRouteState({
                  appId: canonicalAppDetailSlug(appId),
                  connectionId: null,
                })
            : undefined
        }
        onCloseRouteApp={
          appPageUrlsEnabled() ? () => setAppDetailRouteState(null) : undefined
        }
        onInvalidRouteApp={
          appPageUrlsEnabled() ? () => setAppDetailRouteState(null) : undefined
        }
        onRetryNative={() => {
          void features.refetch()
          chat.retryLists()
          void githubStatus.refetch()
          void googleStatus.refetch()
          workspace.refetch()
          officialMcp.retry()
        }}
        nativePending={
          features.isPending ||
          officialMcp.isPending() ||
          chat.loading() ||
          (githubStatus.isPending && githubStatusData() === undefined) ||
          (googleStatus.isPending && googleStatusData() === undefined) ||
          workspace.isPending()
        }
        nativeError={
          !!chat.error() ||
          githubStatus.isError ||
          googleStatus.isError ||
          workspace.isError() ||
          officialMcp.isError()
        }
        onComposioGoogleConnected={
          googleAccounts().length > 0
            ? recommendLegacyGoogleDisconnect
            : undefined
        }
      />

      <Show when={officialMcp.skillsReview()}>
        {(app) => (
          <PluginBundleDialog
            app={{ slug: app().id, name: app().name }}
            onClose={officialMcp.closeSkillsReview}
          />
        )}
      </Show>

      <ChatAppDialog
        app={openChatApp()}
        section={openSection()}
        paidPlanRequired={chat.requiresPaidPlan?.()}
        billingChecking={
          chat.billingReady?.() === false && !chat.billingError?.()
        }
        billingError={chat.billingError?.()}
        onRetryBilling={() => void chat.retryBilling?.()}
        onRefresh={chat.refreshConnections}
        onOpenChange={(open) => {
          if (!open) {
            setOpenAppId(null)
            setOpenSection(undefined)
          }
        }}
        onConnect={async (provider, creds, signal) => {
          const step = await chat.handleConnect(provider, creds, signal)
          if (step.kind === "done" && !signal?.aborted) {
            setOpenAppId(null)
            setOpenSection(undefined)
          }
          return step
        }}
        onDisconnect={chat.handleDisconnect}
      />

      <BrandedConnectorDialog
        app={openBrandedApp()}
        servers={
          openBrandedApp() ? officialMcp.serversFor(openBrandedApp()!) : []
        }
        status={
          openBrandedApp() ? officialMcp.status(openBrandedApp()!) : "available"
        }
        busy={openBrandedApp() ? officialMcp.busy(openBrandedApp()!) : false}
        keyEntry={
          openBrandedApp() ? officialMcp.keyEntry(openBrandedApp()!) : undefined
        }
        onSubmitKey={async (key) => {
          const app = openBrandedApp()
          return app ? officialMcp.submitKey(app, key) : false
        }}
        onCancelKey={officialMcp.closeKeyEntry}
        onOpenChange={(open) => {
          if (!open) {
            officialMcp.closeKeyEntry()
            setOpenAppId(null)
          }
        }}
        onConnect={(server) => {
          const app = openBrandedApp()
          if (app) void officialMcp.connect(app, { server })
        }}
        onSetEnabled={(server, enabled) => {
          const app = openBrandedApp()
          if (app) void officialMcp.setEnabled(app, server, enabled)
        }}
        onDisconnect={(server) => {
          const app = openBrandedApp()
          if (app) void officialMcp.disconnect(app, server)
        }}
      />

      <Show when={openAppId() === BITTENSOR_DISCORD_APP_ID}>
        <Loading fallback={null}>
          <LazyBittensorDiscordDialog
            open={openAppId() === BITTENSOR_DISCORD_APP_ID}
            onOpenChange={(open) => {
              if (!open) setOpenAppId(null)
            }}
          />
        </Loading>
      </Show>

      <SettingsAppDialog
        open={openAppId() === GITHUB_APP_ID}
        onOpenChange={(open) => {
          if (!open) setOpenAppId(null)
        }}
        icon={
          <ConnectorLogo avatar logoKey="github" provider="github" size={22} />
        }
        name="GitHub"
        description={
          <T>Let Ditto Code clone and work on the repositories you choose.</T>
        }
        status={githubAppStatus()}
      >
        <SettingsAppSection
          title={<T>Account and repositories</T>}
          description={
            <T>
              Ditto Code only reaches the repositories you install the app on.
            </T>
          }
        >
          <AccountReach class="mb-3" />
          <GitHubPanel />
        </SettingsAppSection>
      </SettingsAppDialog>

      <GoogleWorkspaceBundleDialog
        bundle={workspace}
        open={openAppId() === GOOGLE_WORKSPACE_APP_ID}
        onOpenChange={(open) => {
          if (!open) setOpenAppId(null)
        }}
        onConnected={
          googleAccounts().length > 0
            ? recommendLegacyGoogleDisconnect
            : undefined
        }
        onReview={reviewGoogleService}
        first={{
          accounts: googleAccounts(),
          services: googleStatusData(),
          isError: googleStatus.isError,
          onManage: () => setOpenAppId(GOOGLE_APP_ID),
        }}
      />

      <Show when={obsidianEnabled()}>
        <ObsidianAppDialog
          open={openAppId() === "obsidian"}
          onOpenChange={(open) => {
            if (!open) setOpenAppId(null)
          }}
          connections={obsidianConnections()}
          loading={obsidianLoading()}
          onRefresh={refreshObsidianConnections}
        />
      </Show>

      <Show when={plaidLocalEnabled() || plaidHasOrphanLocalData()}>
        <SettingsAppDialog
          open={openAppId() === PLAID_LOCAL_APP_ID}
          onOpenChange={(open) => {
            if (!open) setOpenAppId(null)
          }}
          icon={<AppRowIcon icon={<Lock class="h-4 w-4" />} />}
          name="Plaid (Local)"
          description={
            <T>
              Read-only bank accounts and transactions stored strictly on this
              device.
            </T>
          }
          status={
            plaidHasOrphanLocalData() ||
            plaidLocalLoadError() ||
            plaidLocalStatus()?.lastSyncErrorCode
              ? "attention"
              : plaidLocalStatus()?.connected
                ? "connected"
                : "available"
          }
        >
          <PlaidLocalPanel
            onStatusChange={(next) => {
              setPlaidLocalStatus(next)
              if (next === null && !plaidLocalEnabled()) {
                const gen = ++plaidFetchGeneration
                void plaidLocalClient.hasLocalData().then((hasData) => {
                  if (gen !== plaidFetchGeneration || plaidLocalEnabled())
                    return
                  setPlaidHasOrphanLocalData(hasData)
                })
              }
            }}
            onLoadErrorChange={setPlaidLocalLoadError}
          />
        </SettingsAppDialog>
      </Show>

      <Show when={xLocalAuthEnabled()}>
        <SettingsAppDialog
          open={openAppId() === X_LOCAL_APP_ID}
          onOpenChange={(open) => {
            if (!open) setOpenAppId(null)
          }}
          icon={<AppRowIcon icon={<SiTwitter class="h-4 w-4" />} />}
          name="X"
          description={
            <T>
              Sign in directly to x.com inside an isolated local browser window.
              Session cookies stay in your device Keychain and never reach Ditto
              servers.
            </T>
          }
          status={xLocalStatus()?.connected ? "connected" : "available"}
        >
          <SettingsAppSection
            title={<T>Device-only X connection</T>}
            description={
              <T>
                All posting, media upload, and DM actions run locally from this
                computer. Approval cards are on by default and can be configured
                for autonomous agent accounts below.
              </T>
            }
          >
            <XLocalAuthPanel onStatusChange={setXLocalStatus} />
          </SettingsAppSection>
        </SettingsAppDialog>
      </Show>

      <Show when={instagramLocalAuthEnabled() || instagramHasOrphanScheduled()}>
        <SettingsAppDialog
          open={openAppId() === INSTAGRAM_LOCAL_APP_ID}
          onOpenChange={(open) => {
            if (!open) setOpenAppId(null)
          }}
          icon={<AppRowIcon icon={<SiInstagram class="h-4 w-4" />} />}
          name="Instagram"
          description={
            <T>
              Sign in to instagram.com inside Ditto Desktop&apos;s dedicated
              local Chrome profile. Credentials and cookies never leave the
              local profile.
            </T>
          }
          status={
            instagramLocalLoadError() ||
            (!instagramSchedulerEnabled() && instagramHasOrphanScheduled())
              ? "attention"
              : instagramLocalStatus()?.connected
                ? "connected"
                : "available"
          }
        >
          <SettingsAppSection
            title={<T>Local Chrome Instagram session</T>}
            description={
              <T>
                Create single-image or carousel posts and schedule them from
                chat. Approval cards are on by default and can be configured
                below.
              </T>
            }
          >
            <InstagramLocalAuthPanel
              onStatusChange={(next) => {
                setInstagramLocalStatus(next)
                if (next !== null) setInstagramLocalLoadError(false)
              }}
              onScheduledPostsChange={(posts) => {
                if (!instagramSchedulerEnabled()) {
                  const hasActive = posts.some(
                    (p) =>
                      p.status === "scheduled" ||
                      p.status === "publishing" ||
                      p.status === "uncertain" ||
                      p.status === "missed" ||
                      p.status === "failed"
                  )
                  setInstagramHasOrphanScheduled(hasActive)
                }
              }}
            />
          </SettingsAppSection>
        </SettingsAppDialog>
      </Show>

      <SettingsAppDialog
        open={openAppId() === "youtube-analytics"}
        onOpenChange={(open) => {
          if (!open) setOpenAppId(null)
        }}
        icon={<AppRowIcon icon={<YouTubeGlyph />} />}
        name="YouTube Analytics"
        description={
          <T>
            Connect for read-only channel reports or add publishing access.
            Uploads start private. Ditto asks for approval before each change.
          </T>
        }
        status={youtubeStatus()}
      >
        <Show when={googleStatus.isError}>
          <p role="alert">
            <T>Couldn’t check your YouTube connection.</T>
          </p>
          <Button variant="outline" onClick={() => void googleStatus.refetch()}>
            <T>Try again</T>
          </Button>
        </Show>
        <For each={youtubeAccounts()} keyed={(account) => account.id}>
          {(account) => (
            <p>
              <span>{account().email}</span> ·{" "}
              {account().youtubePublishing ? (
                <T>Analytics and publishing</T>
              ) : (
                <T>Read only</T>
              )}
            </p>
          )}
        </For>
        <Show when={googleStatusData()?.youtubeAvailable}>
          <Button
            disabled={youtube.isConnecting() || publishYouTube.isConnecting()}
            onClick={() => void youtube.connect()}
          >
            <T>Connect analytics</T>
          </Button>
          <p>
            <T>
              Google’s publishing permission includes deleting videos. Ditto
              offers uploads, captions, thumbnails, edits and release controls
              only.
            </T>
          </p>
          <Button
            variant="outline"
            disabled={youtube.isConnecting() || publishYouTube.isConnecting()}
            onClick={() => void publishYouTube.connect()}
          >
            <T>Connect analytics and publishing</T>
          </Button>
        </Show>
        <Show when={youtubeAccounts().length > 0}>
          <p>
            <T>
              Disconnecting a Google account also disconnects its other Google
              services in Ditto.
            </T>
          </p>
          <Button variant="outline" onClick={() => setOpenAppId(GOOGLE_APP_ID)}>
            <T>Manage Google accounts</T>
          </Button>
        </Show>
      </SettingsAppDialog>
      <SettingsAppDialog
        open={openAppId() === GOOGLE_APP_ID}
        onOpenChange={(open) => {
          if (!open) setOpenAppId(null)
        }}
        icon={<AppRowIcon icon={<GoogleWorkspaceGlyph />} />}
        name={t(msg("Older Google connection"))}
        description={
          <T>
            Ditto's first way to connect Google. New connections use one Google
            sign-in instead.
          </T>
        }
        status={
          googleStatus.isError
            ? "attention"
            : googleAccounts().length > 0
              ? "connected"
              : "available"
        }
      >
        <GoogleWorkspacePanel />
      </SettingsAppDialog>
    </SettingsPage>
  )
}

// Reserved dialog ids for the two first-party integrations. Chat apps key off
// their provider id, and the connector catalog never advertises these.
const GITHUB_APP_ID = "__github"
const BITTENSOR_DISCORD_APP_ID = "__bittensor_discord"
const YouTubeGlyph: Component = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="4" width="22" height="16" rx="5" fill="#f03" />
    <path d="M10 8.5v7l6-3.5z" fill="white" />
  </svg>
)

const GOOGLE_APP_ID = "__google"
const GOOGLE_WORKSPACE_APP_ID = "__google_workspace"
const PLAID_LOCAL_APP_ID = "__plaid_local"
const X_LOCAL_APP_ID = "__x_local"
const INSTAGRAM_LOCAL_APP_ID = "__instagram_local"
const brandedAppId = (connectorId: string) => `mcp-${connectorId}`

/** Frames a lucide/brand glyph the way ConnectorLogo frames a chat app logo. */
const AppRowIcon: Component<{ icon: JSX.Element }> = (props) => (
  <span class="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border bg-muted/40 text-foreground">
    {props.icon}
  </span>
)

// Workspace has no single mark of its own, and borrowing Gmail's would name
// the wrong product. Four of its service marks in a 2x2 read as "the Google
// apps" without claiming to be one of them.
const GOOGLE_GLYPH_IDS = ["gmail", "calendar", "docs", "drive"] as const

const GoogleWorkspaceGlyph: Component = () => (
  <span class="grid grid-cols-2 gap-[2px]">
    <For each={GOOGLE_GLYPH_IDS}>
      {(id) => {
        const Icon = GOOGLE_APP_ICONS[id]
        return <Show when={Icon}>{(Mark) => <>{Mark()({ size: 11 })}</>}</Show>
      }}
    </For>
  </span>
)

/** The row's one-line summary of what an app is doing right now. */
function chatAppSummary(app: ChatApp, t: ReturnType<typeof useT>): string {
  if (app.needsAttention)
    return t(msg("History sync stopped. Reconnect to resume."))
  const parts: string[] = []
  const installs = app.botInstalls
  if (app.bot === "slack" && installs > 0) {
    parts.push(
      installs === 1
        ? t(msg("1 workspace"))
        : t(msg("{{count}} workspaces"), { count: installs })
    )
  }
  if (app.bot === "discord" && installs > 0) {
    parts.push(
      installs === 1
        ? t(msg("1 server"))
        : t(msg("{{count}} servers"), { count: installs })
    )
  }
  const conn = app.connection
  if (conn) {
    parts.push(
      t(msg("{{count}} messages"), {
        count: conn.messageCount.toLocaleString(),
      })
    )
  }
  if (parts.length > 0) return parts.join(" · ")
  // Nothing live yet: say what the app would do. The pill already carries
  // "Coming soon" / "Not connected", so repeating it here wastes the line.
  if (app.description) return app.description
  if (app.comingSoon) return t(msg("Support is on the way."))
  return t(msg("Not connected yet."))
}

/**
 * The GitHub half of Settings → Apps: link the account, install the app on the
 * repos Ditto Code may touch, and choose which GitHub tools it can call.
 *
 * Panel, not card: it renders inside GitHub's row dialog, so the dialog owns
 * the heading, the status pill, and the description.
 */
export const GitHubPanel: Component = () => {
  const t = useT()
  const status = useGitHubStatus()
  const repos = useGitHubRepos()
  const {
    connect,
    disconnect,
    prepareAppInstallation,
    isConnecting,
    isDisconnecting,
    isInstalling,
  } = useGitHubOAuth()
  const ghTools = useGitHubToolPreferences()
  const { showConfirmationDialog } = useConfirmationDialog()
  const statusData = useRetainedQueryData(status)
  const reposData = useRetainedQueryData(repos)
  const [retainedRepos, setRetainedRepos] = createStore<GitHubRepo[]>([])
  createEffect(
    () => deep(reposData() ?? []),
    (next) => {
      setRetainedRepos(reconcile(next ?? [], (item) => item.id))
    }
  )
  const [search, setSearch] = createSignal("")
  const [langFilter, setLangFilter] = createSignal<string | null>(null)
  const [sortBy, setSortBy] = createSignal<"name" | "updated">("updated")

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: t(msg("Disconnect GitHub")),
      content: t(
        msg(
          "Disconnect GitHub from this Ditto account? Other Ditto accounts using the same GitHub login will stay connected."
        )
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        disconnect()
      },
      variant: "destructive",
    })
  }

  const allRepos = () => retainedRepos

  // Group repos by owner
  const groupedRepos = createMemo(() => {
    const all = allRepos()
    const q = search().toLowerCase()
    const lang = langFilter()

    const filtered = all.filter((r) => {
      if (q && !r.fullName.toLowerCase().includes(q)) return false
      if (lang && r.language !== lang) return false
      return true
    })

    const sorted = [...filtered].sort(
      (a, b) => (sortBy() === "name" ? a.name.localeCompare(b.name) : 0) // already sorted by updated from API
    )

    const groups = new Map<string, typeof sorted>()
    for (const repo of sorted) {
      const owner = repo.fullName.split("/")[0] || "unknown"
      const existing = groups.get(owner) ?? []
      existing.push(repo)
      groups.set(owner, existing)
    }
    return groups
  })

  // All unique languages for filter
  const languages = createMemo(() => {
    const langs = new Set<string>()
    for (const r of allRepos()) {
      if (r.language) langs.add(r.language)
    }
    return [...langs].sort()
  })

  const totalFiltered = createMemo(() => {
    let count = 0
    for (const repos of groupedRepos().values()) count += repos.length
    return count
  })

  return (
    <div class="space-y-4">
      <Show
        when={statusData() !== undefined || status.isError}
        fallback={
          <div
            class="flex items-center gap-2 text-sm text-muted-foreground"
            aria-live="polite"
          >
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Checking connection...</T>
          </div>
        }
      >
        <Show
          when={
            statusData()?.connected &&
            statusData()?.connection &&
            !statusData()?.reauthorizationRequired
          }
          fallback={
            <Show
              when={
                statusData()?.reauthorizationRequired &&
                statusData()?.connection
              }
              fallback={
                <Show
                  when={!status.isError}
                  fallback={
                    <div class="space-y-2" role="alert">
                      <p class="text-sm text-destructive">
                        <T>We couldn&apos;t check your GitHub connection.</T>
                      </p>
                      <Button
                        onClick={() => void status.refetch()}
                        variant="outline"
                        size="sm"
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  }
                >
                  <Button
                    onClick={connect}
                    disabled={isConnecting()}
                    variant="outline"
                    class="gap-2"
                  >
                    <Show
                      when={isConnecting()}
                      fallback={<Github class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    {isConnecting() ? (
                      <T>Connecting...</T>
                    ) : (
                      <T>Connect GitHub</T>
                    )}
                  </Button>
                </Show>
              }
            >
              <div
                class="space-y-3 rounded-lg border border-border bg-muted/40 p-3"
                role="alert"
              >
                <div class="flex items-start gap-3">
                  <Github class="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                  <div class="min-w-0 space-y-1">
                    <p class="text-sm font-medium text-foreground">
                      <T>GitHub connection expired</T>
                    </p>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        @<Var>{statusData()?.connection?.githubLogin}</Var>{" "}
                        needs to reconnect before Ditto can access repositories.
                      </T>
                    </p>
                  </div>
                </div>
                <Button
                  onClick={connect}
                  disabled={isConnecting()}
                  variant="outline"
                  size="sm"
                  class="min-h-11 gap-2"
                >
                  <Show
                    when={isConnecting()}
                    fallback={<Github class="h-4 w-4" />}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  {isConnecting() ? (
                    <T>Reconnecting...</T>
                  ) : (
                    <T>Reconnect GitHub</T>
                  )}
                </Button>
              </div>
            </Show>
          }
        >
          {(_) => {
            const conn = () => statusData()?.connection
            return (
              <div class="space-y-4">
                <div class="flex items-center justify-between gap-3 rounded-lg border border-border bg-foreground/5 p-3">
                  <div class="flex min-w-0 items-center gap-3">
                    <Show
                      when={userAvatarSrc(conn()?.avatarUrl)}
                      fallback={
                        <Github class="h-8 w-8 text-muted-foreground" />
                      }
                    >
                      {(avatarURL) => (
                        <img
                          src={avatarURL()}
                          alt={conn()?.githubLogin}
                          class="h-8 w-8 rounded-full"
                        />
                      )}
                    </Show>
                    <div class="min-w-0">
                      <div class="flex min-w-0 flex-wrap items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {conn()!.githubLogin}
                        </span>
                        <Badge
                          variant="default"
                          class="text-[10px] px-1.5 py-0 gap-1"
                        >
                          <Check class="h-3 w-3" />
                          <T>Connected</T>
                        </Badge>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>Connected</T>{" "}
                        {new Date(conn()!.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleDisconnect}
                    disabled={isDisconnecting()}
                    class="min-h-[44px] min-w-[44px] shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={t(msg("Disconnect GitHub"))}
                  >
                    <Show
                      when={!isDisconnecting()}
                      fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                    >
                      <Unlink class="h-4 w-4" />
                    </Show>
                  </Button>
                </div>

                <GitHubLinkedAccounts
                  accounts={statusData()?.dittoAccounts ?? []}
                />

                {/* Main-agent GitHub tools (official GitHub MCP server) */}
                <div class="rounded-lg border p-3 space-y-3">
                  <div class="flex items-center justify-between gap-3">
                    <div class="space-y-0.5">
                      <div class="text-sm font-medium">
                        <T>Use GitHub tools in chat</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Let the main Ditto agent read code and file or update
                          issues and pull requests directly via GitHub's
                          official tools — no Ditto Code run required.
                        </T>
                      </p>
                    </div>
                    <Switch
                      checked={ghTools.githubTools()}
                      onChange={(v) => ghTools.setGitHubTools(v)}
                      disabled={ghTools.isPending()}
                      aria-label={t(msg("Use GitHub tools in chat"))}
                    />
                  </div>
                  <Show when={ghTools.githubTools()}>
                    <div class="flex items-center justify-between gap-3 border-t pt-3">
                      <div class="space-y-0.5">
                        <div class="text-sm font-medium">
                          <T>Read-only mode</T>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Limits the GitHub tools in chat to reading. Coding
                            tasks and workflows aren't limited by this and can
                            still make changes.
                          </T>
                        </p>
                      </div>
                      <Switch
                        checked={ghTools.githubReadOnly()}
                        onChange={(v) => ghTools.setGitHubReadOnly(v)}
                        disabled={ghTools.isPending()}
                        aria-label={t(msg("GitHub read-only mode"))}
                      />
                    </div>
                  </Show>
                </div>

                {/* Install prompt — shown when connected but app not installed */}
                <Show when={!conn()!.installationId}>
                  <div class="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                    <div class="flex items-center gap-2 text-sm font-medium text-foreground">
                      <Download class="h-4 w-4" />
                      <T>Install Ditto Code on GitHub</T>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Install the app on your GitHub account to grant access
                        to your private repositories and organizations.
                      </T>
                    </p>
                    <Button
                      as="a"
                      href="https://github.com/apps/ditto-code/installations/new"
                      target="_blank"
                      rel="noopener noreferrer"
                      variant="outline"
                      size="sm"
                      class="mt-1 min-h-11 gap-2"
                      aria-busy={isInstalling()}
                      aria-disabled={isInstalling()}
                      onClick={(event: MouseEvent) => {
                        if (isInstalling()) {
                          event.preventDefault()
                          return
                        }
                        prepareAppInstallation()
                      }}
                    >
                      <Show
                        when={!isInstalling()}
                        fallback={<Loader2 class="h-3.5 w-3.5 animate-spin" />}
                      >
                        <Github class="h-3.5 w-3.5" />
                      </Show>
                      {isInstalling() ? (
                        <T>Checking installation...</T>
                      ) : (
                        <T>Install on GitHub</T>
                      )}
                    </Button>
                  </div>
                </Show>

                {/* Repos */}
                <Show
                  when={!repos.isPending}
                  fallback={
                    <div class="space-y-2">
                      <For each={[1, 2, 3]}>
                        {() => <Skeleton class="h-10 w-full rounded-lg" />}
                      </For>
                    </div>
                  }
                >
                  <Show
                    when={allRepos().length > 0}
                    fallback={
                      <Show
                        when={!(repos.isError && allRepos().length === 0)}
                        fallback={
                          <div class="space-y-2" role="alert">
                            <p class="text-sm text-destructive">
                              <T>We couldn&apos;t load your repositories.</T>
                            </p>
                            <Button
                              onClick={() => void repos.refetch()}
                              variant="outline"
                              size="sm"
                            >
                              <T>Try again</T>
                            </Button>
                          </div>
                        }
                      >
                        <p class="text-xs text-muted-foreground/70 py-2">
                          <T>No repositories found.</T>
                        </p>
                      </Show>
                    }
                  >
                    {/* Search + filters */}
                    <div class="space-y-2">
                      <div class="relative">
                        <Search class="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                        <Input
                          value={search()}
                          onInput={(e) => setSearch(e.currentTarget.value)}
                          placeholder={t(msg("Search repos..."))}
                          aria-label={t(msg("Search repositories"))}
                          class="h-8 pl-8 text-xs"
                        />
                      </div>
                      <div class="flex items-center gap-2 flex-wrap">
                        <div class="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setSortBy((s) =>
                                s === "updated" ? "name" : "updated"
                              )
                            }
                            class="rounded-md border border-border px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted"
                          >
                            <T>Sort:</T>{" "}
                            {sortBy() === "updated" ? (
                              <T>Recently updated</T>
                            ) : (
                              <T>Name</T>
                            )}
                          </button>
                        </div>
                        <Show when={languages().length > 1}>
                          <select
                            value={langFilter() ?? ""}
                            onChange={(e) =>
                              setLangFilter(e.currentTarget.value || null)
                            }
                            class="min-h-11 rounded-md border border-border bg-transparent px-3 text-xs text-muted-foreground"
                            aria-label={t(
                              msg("Filter GitHub repositories by language")
                            )}
                          >
                            <option value="">{t(msg("All languages"))}</option>
                            <For each={languages()}>
                              {(lang) => <option value={lang}>{lang}</option>}
                            </For>
                          </select>
                        </Show>
                        <span class="text-[10px] text-muted-foreground ml-auto">
                          <T>
                            <Var>{totalFiltered()}</Var> /{" "}
                            <Var>{allRepos().length}</Var> repos
                          </T>
                        </span>
                      </div>
                    </div>

                    {/* Grouped by owner */}
                    <div
                      class="max-h-[400px] space-y-3 overflow-y-auto"
                      data-scroll-reset-guard
                    >
                      <For each={[...groupedRepos().entries()]}>
                        {([owner, ownerRepos]) => (
                          <div class="space-y-1">
                            <div class="flex items-center gap-1.5 px-1 pt-1">
                              <FolderGit2 class="h-3 w-3 text-muted-foreground" />
                              <span class="text-[11px] font-medium text-muted-foreground">
                                {owner}
                              </span>
                              <span class="text-[10px] text-muted-foreground/60">
                                ({ownerRepos.length})
                              </span>
                            </div>
                            <For each={ownerRepos}>
                              {(repo) => (
                                <a
                                  href={repo.htmlUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  class="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm transition-colors hover:bg-muted/50"
                                >
                                  <span class="truncate font-medium flex-1 min-w-0">
                                    {repo.name}
                                  </span>
                                  <Show when={repo.private}>
                                    <Lock class="h-3 w-3 flex-shrink-0 text-muted-foreground" />
                                  </Show>
                                  <Show when={repo.language}>
                                    <span class="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground flex-shrink-0">
                                      {repo.language}
                                    </span>
                                  </Show>
                                </a>
                              )}
                            </For>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              </div>
            )
          }}
        </Show>
      </Show>
    </div>
  )
}

// SLACK_LIMIT_FIELDS drives the "Advanced" turn-limit inputs. Defaults + maxes
// mirror the backend (pkg/services/chatplatform/turn.go); the help text doubles
// as the field description. 0/empty means "use the default".
const SLACK_LIMIT_FIELDS = [
  {
    key: "maxTurns",
    label: msg("Reasoning rounds"),
    help: msg(
      "How many model⇄tool rounds one reply may take. Higher = deeper agentic reasoning, but slower."
    ),
    def: 5,
    max: 12,
  },
  {
    key: "maxToolCalls",
    label: msg("Tool calls per reply"),
    help: msg(
      "Total tool calls allowed across one reply. Higher = gathers/acts more in a single answer."
    ),
    def: 10,
    max: 40,
  },
  {
    key: "maxHistory",
    label: msg("History messages"),
    help: msg(
      "How many prior thread messages are loaded as context. Higher = better continuity, more tokens."
    ),
    def: 20,
    max: 100,
  },
  {
    key: "retrievalTopN",
    label: msg("Memories retrieved"),
    help: msg(
      "How many memories are pulled to ground a reply. Higher = broader recall, but more noise."
    ),
    def: 6,
    max: 25,
  },
] as const

const SlackInstallRow: Component<{
  install: SlackInstall
  onDisconnect: () => void
}> = (props) => {
  const t = useT()
  const updateInstall = useUpdateSlackInstall()
  const graphs = useAccessibleKnowledgeGraphs()
  const toolCatalog = useAutomationTools()

  // Local optimistic mirror of the JSONB settings. Several quick toggles in the
  // tool matrix each send the full settings blob; spreading the (still-stale)
  // server copy would clobber the previous toggle before its refetch lands, so we
  // accumulate into a draft and resync from server truth when the persisted
  // settings change (each mutation refetch reflects our just-saved value).
  const [draft, setDraft] = createSignal<SlackInstallSettings>(
    snapshot(props.install.settings ?? {})
  )
  createEffect(
    () => deep(props.install.settings ?? {}),
    (settings) => {
      setDraft(settings)
    }
  )

  // The central Space being saved. Every edit sends the whole settings, so none
  // may start before the draft has the list saved along with it.
  const [nextCentral, setNextCentral] = createSignal<string>()
  const savingCentral = () => nextCentral() !== undefined
  const shownCentral = () => nextCentral() ?? defaultKgId()

  const commitSettings = (patch: Partial<SlackInstallSettings>) => {
    if (savingCentral()) return
    const next = { ...draft(), ...patch }
    setDraft(next)
    void updateInstall
      .mutate({ installId: props.install.id, patch: { settings: next } })
      // A refused change was not stored. Left in the draft, it would be sent
      // again with every later edit and refuse those too. The hook shows why.
      .catch(() => setDraft(snapshot(props.install.settings ?? {})))
  }

  const memorySavesEnabled = createMemo(
    () => draft().memorySavesEnabled ?? false
  )
  const defaultKgId = createMemo(() => props.install.defaultKgId ?? "")
  const responseMode = createMemo(() => draft().responseMode ?? "mention")
  const allowedTools = createMemo(() => draft().allowedTools ?? [])
  const autoApproveTools = createMemo(() => draft().autoApproveTools ?? [])
  const readGraphIds = createMemo(() => draft().readGraphIds ?? [])
  // Spaces ticked by hand stay a list with checkboxes, also when only the
  // central Space is left. Choosing "Only the central Space" ends that.
  const [pickedByHand, setPickedByHand] = createSignal(false)
  // Kept while a new central Space is saved: it arrives before the draft does.
  const centralOnly = createMemo<boolean>((shown) =>
    savingCentral() && shown !== undefined
      ? shown
      : !pickedByHand() && readsOnlyCentral(readGraphIds(), defaultKgId())
  )
  const codeMode = createMemo(() => draft().codeMode ?? "auto")

  // Graphs the user may WRITE channel memories into: their writable, non-main
  // graphs (the backend rejects the main KG as a shared channel target).
  const writableGraphs = createMemo(() =>
    graphs.isPending
      ? []
      : (queryData(graphs)?.knowledgeGraphs ?? []).filter(
          (g) => g.canWrite && !g.isMain
        )
  )
  const writableSpaces = createMemo(() =>
    writableGraphs().map((g) => ({
      kgID: g.kgID,
      label: knowledgeGraphLabel(g),
    }))
  )
  const selectedGraphLabel = createMemo(() => {
    const g = writableGraphs().find((k) => k.kgID === defaultKgId())
    return g ? knowledgeGraphLabel(g) : ""
  })
  // Saving is only actually live when BOTH the toggle is on AND a graph is
  // chosen — mirror the backend gate (resolveChannelWriteGraph) so the UI never
  // implies memories are being saved when they aren't.
  const savingLive = createMemo(() => memorySavesEnabled() && !!defaultKgId())

  // Graphs Ditto can READ from: the sender's readable, non-main shared/subscribed
  // graphs (main is always available in DMs / never read in channels, so listing
  // it here would be meaningless). Empty selection = read from all of them.
  const readableGraphs = createMemo(() =>
    graphs.isPending
      ? []
      : (queryData(graphs)?.knowledgeGraphs ?? []).filter(
          (g) => g.canRead !== false && !g.isMain
        )
  )

  // Any Space the picker offers has a name, also one the person can only
  // write to.
  const centralLabel = createMemo(() => {
    const g = [...writableGraphs(), ...readableGraphs()].find(
      (k) => k.kgID === shownCentral()
    )
    return g ? knowledgeGraphLabel(g) : ""
  })

  const csv = (a: string[]) => a.join(",")
  const fromCsv = (v: string) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)

  const handleMemorySavesToggle = (enabled: boolean) => {
    track("apps", { action: "slack_memory_saves", enabled })
    commitSettings({ memorySavesEnabled: enabled })
  }

  const handleReadScopeChange = (ids: string[]) => {
    track("apps", {
      action: "slack_read_scope",
      mode: readsOnlyCentral(ids, defaultKgId()) ? "central" : "shared",
    })
    setPickedByHand(false)
    commitSettings({ readGraphIds: ids })
  }

  let pickerToFocus: Element | null = null
  createEffect(
    () => savingCentral() || updateInstall.isPending,
    (busy) => {
      if (busy || !(pickerToFocus instanceof HTMLElement)) return
      // A control loses the focus while it is disabled.
      if (document.activeElement === document.body) pickerToFocus.focus()
      pickerToFocus = null
    }
  )

  const handleGraphChange = (kgID: string) => {
    if (savingCentral()) return
    track("apps", { action: "slack_default_graph", set: !!kgID })
    const old = defaultKgId()
    const reads = readGraphIds()
    // Shown as "Only the central Space", so channels go on to the new one,
    // also when the list names the old one by its id.
    const settings =
      kgID && centralOnly() && reads.includes(old)
        ? {
            ...draft(),
            readGraphIds: reads.map((id) => (id === old ? kgID : id)),
          }
        : undefined
    pickerToFocus = document.activeElement
    setNextCentral(kgID)
    void updateInstall
      .mutate({
        installId: props.install.id,
        patch: { ...(settings && { settings }), defaultKgId: kgID },
      })
      // The hook shows why. Nothing was stored, so the old Space is shown again.
      .catch(() => {})
      .finally(() => setNextCentral(undefined))
  }

  const readSpaces = createMemo(() =>
    namedReadSpaces(readGraphIds(), defaultKgId())
  )
  const confirmWideReads = useConfirmWideReads()
  const toggleReadGraph = (kgID: string, input: HTMLInputElement) => {
    const next = toggleReadSpace(
      readGraphIds(),
      defaultKgId(),
      kgID,
      input.checked
    )
    const named = (ids: string[]) => namedReadSpaces(ids, defaultKgId())
    const save = (ids: string[]) => {
      setPickedByHand(named(ids).length > 0)
      commitSettings({ readGraphIds: ids })
    }
    // A list that follows the central Space keeps it, so unchecking it last
    // leaves the list as it was.
    const lastOne = !input.checked && named(next).includes(kgID)
    if (next.length > 0 && !lastOne) return save(next)
    // Without its last Space, the list would read every shared Space.
    input.checked = true
    confirmWideReads(() => save([]))
  }

  const handleCodeModeChange = (mode: "off" | "auto" | "always") => {
    track("apps", { action: "slack_code_mode", mode })
    // Store undefined for the "auto" default so the settings blob stays minimal
    // (the backend also collapses "auto" → unset).
    commitSettings({ codeMode: mode === "auto" ? undefined : mode })
  }

  const handleLimitChange = (
    key: "maxTurns" | "maxToolCalls" | "maxHistory" | "retrievalTopN",
    raw: string,
    max: number
  ) => {
    // 0 / empty = "use the default" (stored as undefined to keep the blob small);
    // anything positive is clamped to the hard max the backend also enforces.
    const n = Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)))
    commitSettings({ [key]: n === 0 ? undefined : n })
  }

  return (
    <div class="min-w-0 space-y-3 rounded-lg border border-border bg-foreground/5 p-3">
      <div class="flex min-w-0 items-start justify-between gap-2">
        <div class="flex items-center gap-3 min-w-0">
          <Slack class="h-8 w-8 text-muted-foreground flex-shrink-0" />
          <div class="min-w-0">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="text-sm font-medium truncate">
                {props.install.teamName || props.install.teamId}
              </span>
              <Badge
                variant="default"
                class="text-[10px] px-1.5 py-0 gap-1 flex-shrink-0"
              >
                <Check class="h-3 w-3" />
                <T>Connected</T>
              </Badge>
            </div>
            <Show when={props.install.createdAt}>
              <p class="text-xs text-muted-foreground">
                <T>Connected</T>{" "}
                {new Date(props.install.createdAt).toLocaleDateString()}
              </p>
            </Show>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onDisconnect}
          class="min-h-[44px] min-w-[44px] text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label={t(msg("Disconnect {{name}}"), {
            name: props.install.teamName || props.install.teamId,
          })}
        >
          <Unlink class="h-4 w-4" />
        </Button>
      </div>

      {/* Per-install config */}
      <fieldset
        disabled={savingCentral()}
        class="min-w-0 rounded-lg border p-3 space-y-3"
      >
        <SlackReadScope
          installId={props.install.id}
          centralOnly={centralOnly()}
          centralKgId={shownCentral()}
          centralLabel={centralLabel()}
          centralUnavailable={
            !graphs.isPending &&
            !graphs.isError &&
            !!shownCentral() &&
            !centralLabel()
          }
          spaces={writableSpaces()}
          spacesLoaded={!graphs.isPending && !graphs.isError}
          disabled={updateInstall.isPending}
          onReadChange={handleReadScopeChange}
          onCentralChange={handleGraphChange}
        >
          <Show when={readableGraphs().length > 0}>
            <div class="space-y-1">
              <p class="text-xs text-muted-foreground">
                <T>
                  Check specific Spaces to limit reads to just those. In direct
                  messages, your personal memory is always available.
                </T>
              </p>
              <For each={readableGraphs()}>
                {(g) => (
                  <label class="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={readSpaces().includes(g.kgID)}
                      onChange={(e) => toggleReadGraph(g.kgID, e.currentTarget)}
                      disabled={updateInstall.isPending}
                      class="h-3.5 w-3.5"
                    />
                    <span class="truncate">{knowledgeGraphLabel(g)}</span>
                  </label>
                )}
              </For>
              <p class="text-xs text-muted-foreground">
                {readSpaces().length === 0 ? (
                  <T>Reading from all accessible workspaces.</T>
                ) : (
                  <Plural
                    n={readSpaces().length}
                    one="Reading from 1 selected workspace only."
                    other="Reading from {n} selected workspaces only."
                  />
                )}
              </p>
            </div>
          </Show>
        </SlackReadScope>

        {/* Channel memory saving */}
        <div class="flex items-center justify-between gap-3 border-t pt-3">
          <div class="space-y-0.5">
            <div class="text-sm font-medium">
              <T>Save channel memories</T>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                Let Ditto remember channel conversations in this workspace,
                saved to one shared workspace the whole team can search. Off by
                default. Your DMs always save to your personal memory,
                regardless of this setting.
              </T>
            </p>
          </div>
          <Switch
            checked={memorySavesEnabled()}
            onChange={handleMemorySavesToggle}
            disabled={updateInstall.isPending}
            aria-label={t(msg("Save channel memories"))}
          />
        </div>

        {/* Shared graph picker — required for channel saving to take effect */}
        <Show when={memorySavesEnabled()}>
          <div class="space-y-1.5 border-t pt-3">
            {/* With the central Space alone, it is chosen above. */}
            <Show when={!centralOnly()}>
              <CentralSpacePicker
                installId={props.install.id}
                value={shownCentral()}
                valueLabel={centralLabel()}
                spaces={writableSpaces()}
                disabled={updateInstall.isPending}
                onChange={handleGraphChange}
              />
            </Show>
            <Show
              when={defaultKgId()}
              fallback={
                <div class="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <AlertTriangle class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                  <span>
                    <T>
                      Pick a shared workspace so channel memories have a home —
                      until then nothing is saved from channels.
                    </T>
                  </span>
                </div>
              }
            >
              <p class="text-xs text-muted-foreground">
                <T>Channel memories save to</T>{" "}
                <span class="font-medium">
                  {selectedGraphLabel() || t(msg("the selected workspace"))}
                </span>
                <T>, visible to anyone with access to it.</T>{" "}
                <T>
                  Tasks started through the bot in channels, and their results,
                  can be seen by everyone with access to that Space.
                </T>
              </p>
            </Show>
          </div>
        </Show>

        {/* Tools Ditto can use + per-tool auto-run */}
        <div class="space-y-2 border-t pt-3">
          <div class="space-y-0.5">
            <div class="text-sm font-medium">
              <T>Tools Ditto can use</T>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                By default Ditto can use every tool you've connected. Uncheck
              </T>{" "}
              <span class="font-medium">
                <T>Allow</T>
              </span>{" "}
              <T>to restrict what it can do in this workspace.</T>{" "}
              <span class="font-medium">
                <T>Auto-run</T>
              </span>{" "}
              <T>
                lets an action that changes things (send, delete, settings, run
                code, connected-app writes) execute without asking first.
                Otherwise, Ditto stops and asks for approval.
              </T>
            </p>
          </div>
          <ToolAccessMatrix
            catalog={
              toolCatalog.isPending ? [] : (queryData(toolCatalog)?.tools ?? [])
            }
            loading={toolCatalog.isPending}
            error={toolCatalog.isError}
            allByDefault
            priorityToolkits={["slack"]}
            allowed={csv(allowedTools())}
            autoApprove={csv(autoApproveTools())}
            onAllowedChange={(v) =>
              commitSettings({
                allowedTools: fromCsv(v),
                autoApproveTools: autoRunWithin(autoApproveTools(), fromCsv(v)),
              })
            }
            onAutoApproveChange={(v) =>
              commitSettings({ autoApproveTools: fromCsv(v) })
            }
          />
        </div>

        {/* Code Mode — how Ditto uses tools */}
        <div class="space-y-1.5 border-t pt-3">
          <label
            for={`slack-codemode-${props.install.id}`}
            class="text-sm font-medium"
          >
            <T>How Ditto uses tools</T>
          </label>
          <p class="text-xs text-muted-foreground">
            <span class="font-medium">
              <T>Auto</T>
            </span>{" "}
            <T>
              (recommended): Ditto writes and runs sandboxed code for fast
              computation and to combine many tools in one step.
            </T>{" "}
            <span class="font-medium">
              <T>Off</T>
            </span>
            <T>: only direct, one-at-a-time tool calls.</T>{" "}
            <span class="font-medium">
              <T>Always</T>
            </span>
            <T>: prefer code even for simple asks.</T>
          </p>
          <select
            id={`slack-codemode-${props.install.id}`}
            value={codeMode()}
            onChange={(e) =>
              handleCodeModeChange(
                e.currentTarget.value as "off" | "auto" | "always"
              )
            }
            disabled={updateInstall.isPending}
            class="w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground disabled:opacity-50"
          >
            <option value="auto">
              {t(msg("Auto: code when it helps (recommended)"))}
            </option>
            <option value="off">{t(msg("Off: direct tool calls only"))}</option>
            <option value="always">{t(msg("Always: prefer code mode"))}</option>
          </select>
        </div>

        {/* Advanced — per-install turn limits */}
        <details class="border-t pt-3">
          <summary class="cursor-pointer text-sm font-medium select-none">
            <T>Advanced limits</T>
          </summary>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Tune how much work one reply may do. Leave a field at 0 to use the
              recommended default. Higher values are clamped to a safe maximum
              that keeps replies fast.
            </T>
          </p>
          <div class="mt-2 space-y-2">
            <For each={SLACK_LIMIT_FIELDS}>
              {(f) => (
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0 space-y-0.5">
                    <div class="text-xs font-medium">{t(f.label)}</div>
                    <p class="text-[11px] text-muted-foreground">{t(f.help)}</p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={f.max}
                    placeholder={String(f.def)}
                    value={draft()[f.key] ? String(draft()[f.key]) : ""}
                    onChange={(e) =>
                      handleLimitChange(f.key, e.currentTarget.value, f.max)
                    }
                    disabled={updateInstall.isPending}
                    aria-label={t(f.label)}
                    class="w-16 flex-shrink-0 rounded-md border border-border bg-transparent px-2 py-1 text-xs text-foreground text-right disabled:opacity-50"
                  />
                </div>
              )}
            </For>
          </div>
        </details>

        <p class="text-xs text-muted-foreground border-t pt-3">
          <T>Ditto responds</T>{" "}
          <span class="font-medium">
            {responseMode() === "all" ? (
              <T>to every message</T>
            ) : (
              <T>only when mentioned</T>
            )}
          </span>{" "}
          <T>in this workspace.</T>
          <Show when={savingLive()}>
            {" "}
            <T>Channel memories are being saved.</T>
          </Show>
        </p>
      </fieldset>
    </div>
  )
}

const SLACK_CODE_CLASS =
  "rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
const SLACK_STEP_BADGE_CLASS =
  "flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary"

// SlackSetupGuide explains how to actually use the bot once a workspace is
// connected. Pre-connect it shows a short capability list; connected it shows
// step-by-step instructions. DMs are the fully personal memory-backed path;
// channels read the shared/company knowledge the sender can access and — when
// "Save channel memories" is enabled with a shared graph — can save into it too.
const SlackSetupGuide: Component<{ connected: boolean }> = (props) => {
  return (
    <Show
      when={props.connected}
      fallback={
        <ul class="space-y-1.5 text-xs text-muted-foreground">
          <li class="flex items-start gap-2">
            <MessageSquare class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>DM Ditto for private, memory-backed answers.</T>
            </span>
          </li>
          <li class="flex items-start gap-2">
            <AtSign class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>Mention</T> <span class="font-medium">@Ditto</span>{" "}
              <T>in a channel, or run</T>{" "}
              <span class="font-medium">/ditto</span> <T>anywhere.</T>
            </span>
          </li>
          <li class="flex items-start gap-2">
            <Lock class="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <T>
                Ditto only replies when you address it — it never reads channels
                passively.
              </T>
            </span>
          </li>
        </ul>
      }
    >
      {/* A disclosure once connected: the steps matter on day one and get in
          the way every day after, so they stay one click from the controls
          instead of pushing them below the fold. */}
      <details class="space-y-3 rounded-lg border bg-muted/30 p-3">
        <summary class="cursor-pointer text-sm font-medium select-none">
          <T>Getting started in Slack</T>
        </summary>
        <ol class="mt-3 space-y-2.5 text-xs text-muted-foreground">
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>1</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>DM Ditto.</T>
                </span>{" "}
                <T>In Slack, open a direct message with the</T>{" "}
                <span class="font-medium">Ditto</span>{" "}
                <T>app and ask a question.</T>
              </div>
              <div>
                <T>
                  The first time, Ditto replies with a one-tap link to connect
                  your account. Open it and sign in. After that your DMs use and
                  grow your personal memory, just like chatting here.
                </T>
              </div>
            </div>
          </li>
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>2</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>Add it to a channel.</T>
                </span>{" "}
                <T>Type</T> <code class={SLACK_CODE_CLASS}>/invite @Ditto</code>{" "}
                <T>in the channel, then mention it:</T>
              </div>
              <div>
                <code class={SLACK_CODE_CLASS}>
                  <T>@Ditto what did we decide about pricing?</T>
                </code>
              </div>
              <div>
                <T>Ditto answers in a thread to keep things tidy.</T>
              </div>
            </div>
          </li>
          <li class="flex gap-2.5">
            <span class={SLACK_STEP_BADGE_CLASS}>3</span>
            <div class="space-y-1 pt-0.5">
              <div>
                <span class="font-medium text-foreground">
                  <T>Or use the slash command.</T>
                </span>{" "}
                <T>Run</T>{" "}
                <code class={SLACK_CODE_CLASS}>
                  <T>/ditto your question</T>
                </code>{" "}
                <T>from any channel, even ones Ditto hasn't been added to.</T>
              </div>
            </div>
          </li>
        </ol>
        <p class="mt-3 border-t pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
          <span class="font-medium">
            <T>DMs</T>
          </span>{" "}
          <T>
            use and save your personal memory. In channels, Ditto draws on the
            shared Spaces set for the workspace that you have access to, but
            never anyone's private notes. It can save channel memories to a
            shared team workspace once you enable it below.
          </T>
        </p>
      </details>
    </Show>
  )
}

// MCP connection values for Slack's "Add MCP Server" dialog. Ditto's MCP server
// (streamable HTTP at /mcp) speaks OAuth with Dynamic Client Registration, and
// /userinfo returns {"sub": "<uid>"} — so Slack keys each user to their own Ditto
// account via $.sub. URLs are derived from the configured API base so each
// environment shows its own host. See pkg/mcp + pkg/oauth on the backend.
const MCP_SERVER_URL = `${BASE_URL}/mcp`
const MCP_IDENTITY_URL = `${BASE_URL}/userinfo`

// CopyField renders a labelled, copyable value for the MCP setup instructions.
const CopyField: Component<{ label: string; value: string; hint?: string }> = (
  props
) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (await copyTextToClipboard(props.value)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }
  return (
    <div class="space-y-1">
      <div class="text-[11px] font-medium text-foreground">{props.label}</div>
      <div class="flex items-center gap-2">
        <code
          class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground"
          title={props.value}
        >
          {props.value}
        </code>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 flex-shrink-0 px-2"
          onClick={copy}
          aria-label={t(msg("Copy {{label}}"), { label: props.label })}
        >
          <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" />}>
            <Check class="h-3.5 w-3.5 text-foreground" />
          </Show>
        </Button>
      </div>
      <Show when={props.hint}>
        <div class="text-[10px] leading-relaxed text-muted-foreground">
          {props.hint}
        </div>
      </Show>
    </div>
  )
}

// SlackMCPGuide walks the user through connecting Ditto's MCP server to Slack AI
// (Slack's native "Add MCP Server" connector) so Slack's assistant can search and
// save Ditto memories directly — separate from, and complementary to, the Ditto
// bot above.
const SlackMCPGuide: Component = () => {
  const t = useT()
  return (
    <details class="space-y-3 rounded-lg border bg-muted/30 p-3">
      <summary class="flex cursor-pointer items-center gap-2 select-none">
        <Server class="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        <span class="text-sm font-medium">
          <T>Use Ditto memory in Slack AI (MCP)</T>
        </span>
      </summary>
      <p class="mt-3 text-xs text-muted-foreground">
        <T>You can also plug Ditto's memory into</T>{" "}
        <span class="font-medium">Slack AI</span>{" "}
        <T>
          as an MCP server, so Slack's own assistant can search and save your
          Ditto memories. In Slack, go to
        </T>{" "}
        <span class="font-medium">
          <T>
            Settings &amp; administration → Workspace/Org settings → Slack AI →
            MCP servers
          </T>
        </span>{" "}
        <T>and click</T>{" "}
        <span class="font-medium">
          <T>Add MCP Server</T>
        </span>
        <T>, then enter:</T>
      </p>
      <div class="space-y-2.5">
        <CopyField label={t(msg("Name"))} value="Ditto" />
        <CopyField label={t(msg("URL"))} value={MCP_SERVER_URL} />
        <div class="space-y-1">
          <div class="text-[11px] font-medium text-foreground">
            <T>Auth type</T>
          </div>
          <code class={SLACK_CODE_CLASS}>Dynamic Client Registration</code>
        </div>
        <CopyField
          label={t(msg("Identity URL (optional)"))}
          value={MCP_IDENTITY_URL}
        />
        <CopyField
          label={t(msg("Account Identifier (optional)"))}
          value="$.sub"
          hint={t(msg("Keys each Slack user to their own Ditto account."))}
        />
      </div>
      <p class="mt-3 border-t pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
        <T>
          On save, Slack sends each user through a one-time Ditto sign-in to
          authorize access. Everyone connects their own memory, and you can
          revoke it anytime from your Ditto account settings.
        </T>
      </p>
    </details>
  )
}

/**
 * The Discord half of "/ditto in Discord": adding the bot to servers, listing
 * the servers it's in, and removing it.
 *
 * Panel, not card: it renders inside Discord's app dialog (under the
 * history-sync section), so the dialog owns the heading and the feature gate.
 * See ChatAppDialog.
 */
export const DiscordBotPanel: Component<{
  paidPlanRequired?: boolean
  billingChecking?: boolean
  /** Open at "Use my own bot" (an in-chat setup card asked for it). */
  ownBot?: boolean
}> = (props) => {
  const t = useT()
  const status = useDiscordStatus()
  const { connect, disconnect, isConnecting } = useDiscordOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [showOwnBot, setShowOwnBot] = createSignal(!!props.ownBot)
  createEffect(
    () => props.ownBot,
    (requested) => {
      if (requested) setShowOwnBot(true)
    }
  )

  const handleConnect = () => {
    if (!props.paidPlanRequired && !props.billingChecking) connect()
  }

  const installs = createMemo(() => queryData(status)?.installs ?? [])

  const installName = (install: DiscordInstall) => {
    const server = install.teamName || install.teamId
    return install.botIdentity === "byob"
      ? `${server} · ${install.botApplicationId || t(msg("Your bot"))}`
      : server
  }

  const handleDisconnect = (install: DiscordInstall) => {
    showConfirmationDialog({
      title: t(
        install.botIdentity === "byob"
          ? msg("Disconnect Discord bot")
          : msg("Remove Discord server")
      ),
      content: t(
        install.botIdentity === "byob"
          ? msg("Disconnect {{name}} from Ditto? Your bot stays in the server.")
          : msg(
              "Remove {{name}}? The Ditto bot will leave this server and stop responding to /ditto."
            ),
        { name: installName(install) }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("apps", { action: "disconnect_discord" })
        disconnect(install.id)
      },
      variant: "destructive",
    })
  }

  return (
    <div class="space-y-4">
      <p class="text-sm text-muted-foreground">
        <T>Add the Ditto bot to a Discord server, then ask it with</T>{" "}
        <code>/ditto</code>
        <T>. It answers from shared Spaces you have access to.</T>
      </p>

      <Show
        when={!status.isPending}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Checking connection...</T>
          </div>
        }
      >
        <Show
          when={queryData(status)?.connected && installs().length > 0}
          fallback={
            <Show
              when={!(status.isError && !queryData(status))}
              fallback={
                <div class="space-y-2" role="alert">
                  <p class="text-sm text-destructive">
                    <T>We couldn&apos;t check your Discord connection.</T>
                  </p>
                  <Button
                    onClick={() => void status.refetch()}
                    variant="outline"
                    size="sm"
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <Button
                onClick={handleConnect}
                disabled={
                  props.paidPlanRequired ||
                  props.billingChecking ||
                  isConnecting()
                }
                variant="outline"
                class="gap-2"
              >
                <Show
                  when={isConnecting()}
                  fallback={<MessageSquare class="h-4 w-4" />}
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                {isConnecting() ? <T>Connecting...</T> : <T>Add to Discord</T>}
              </Button>
            </Show>
          }
        >
          <div class="space-y-3">
            <ul class="space-y-2">
              <For each={installs()}>
                {(install) => (
                  <li class="flex items-center justify-between gap-2 text-sm">
                    <div class="flex items-center gap-2 min-w-0">
                      <MessageSquare class="h-4 w-4 text-muted-foreground flex-shrink-0" />
                      <span class="truncate">
                        {install.teamName || install.teamId}
                      </span>
                      <Show when={install.botIdentity === "byob"}>
                        <span class="text-muted-foreground">
                          <T>Your bot</T>
                          <Show when={install.botApplicationId}>
                            {(id) => (
                              <span class="ml-1 font-mono text-xs">{id()}</span>
                            )}
                          </Show>
                          {/* The command it answers to (DITTO-3532); older
                              backends omit it, and then it is /ditto. */}
                          <code
                            class="ml-1 font-mono text-xs"
                            data-testid="discord-install-command"
                          >
                            /{install.commandName || "ditto"}
                          </code>
                        </span>
                      </Show>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="min-h-11 min-w-11 p-0 text-muted-foreground hover:text-destructive flex-shrink-0"
                      onClick={() => handleDisconnect(install)}
                      aria-label={t(msg("Remove {{name}}"), {
                        name: installName(install),
                      })}
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </Button>
                  </li>
                )}
              </For>
            </ul>
            <Button
              onClick={handleConnect}
              disabled={
                props.paidPlanRequired ||
                props.billingChecking ||
                isConnecting()
              }
              variant="outline"
              size="sm"
              class="gap-2"
            >
              <Show when={isConnecting()} fallback={<Plus class="h-4 w-4" />}>
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              {isConnecting() ? (
                <T>Connecting...</T>
              ) : (
                <T>Add another server</T>
              )}
            </Button>
          </div>
        </Show>
      </Show>
      <Button
        variant="ghost"
        class="min-h-11 gap-2"
        aria-expanded={showOwnBot() ? "true" : "false"}
        onClick={() => setShowOwnBot(!showOwnBot())}
      >
        <T>Use my own bot</T>
        <ChevronDown
          class={
            showOwnBot()
              ? "h-4 w-4 rotate-180 transition-transform"
              : "h-4 w-4 transition-transform"
          }
          aria-hidden="true"
        />
      </Button>
      <Show when={showOwnBot()}>
        <DiscordBYOBPanel
          disabled={props.paidPlanRequired || props.billingChecking}
        />
      </Show>
    </div>
  )
}

/**
 * The Slack half of "/ditto in Slack": installing the app in a workspace, the
 * per-workspace bot settings, how to talk to it, and the optional Slack AI MCP
 * hookup.
 *
 * Panel, not card — see DiscordBotPanel. The two long guides sit behind
 * disclosures so the dialog opens on the controls, not on a wall of prose.
 */
export const SlackBotPanel: Component<{
  paidPlanRequired?: boolean
  billingChecking?: boolean
}> = (props) => {
  const t = useT()
  const status = useSlackStatus()
  const { connect, disconnect, isConnecting } = useSlackOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const handleConnect = () => {
    if (!props.paidPlanRequired && !props.billingChecking) connect()
  }

  const installs = createMemo(() => queryData(status)?.installs ?? [])

  const handleDisconnect = (install: SlackInstall) => {
    showConfirmationDialog({
      title: t(msg("Remove Slack workspace")),
      content: t(
        msg(
          "Remove {{name}}? Ditto will stop responding in this workspace until you reconnect."
        ),
        { name: install.teamName || install.teamId }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("apps", { action: "disconnect_slack" })
        disconnect(install.id)
      },
      variant: "destructive",
    })
  }

  return (
    <div class="space-y-4">
      {/* No intro line: the dialog section above already says what this is. */}
      <Show
        when={!status.isPending}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Checking connection...</T>
          </div>
        }
      >
        <Show
          when={queryData(status)?.connected && installs().length > 0}
          fallback={
            <Show
              when={!(status.isError && !queryData(status))}
              fallback={
                <div class="space-y-2" role="alert">
                  <p class="text-sm text-destructive">
                    <T>We couldn&apos;t check your Slack connection.</T>
                  </p>
                  <Button
                    onClick={() => void status.refetch()}
                    variant="outline"
                    size="sm"
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <div class="space-y-3">
                <Button
                  onClick={handleConnect}
                  disabled={
                    props.paidPlanRequired ||
                    props.billingChecking ||
                    isConnecting()
                  }
                  variant="outline"
                  class="gap-2"
                >
                  <Show
                    when={isConnecting()}
                    fallback={<Slack class="h-4 w-4" />}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  {isConnecting() ? <T>Connecting...</T> : <T>Connect Slack</T>}
                </Button>
                <SlackSetupGuide connected={false} />
              </div>
            </Show>
          }
        >
          <div class="space-y-3">
            <SlackSetupGuide connected={true} />
            <For each={installs()}>
              {(install) => (
                <SlackInstallRow
                  install={install}
                  onDisconnect={() => handleDisconnect(install)}
                />
              )}
            </For>
            <Button
              onClick={handleConnect}
              disabled={
                props.paidPlanRequired ||
                props.billingChecking ||
                isConnecting()
              }
              variant="outline"
              size="sm"
              class="gap-2"
            >
              <Show when={isConnecting()} fallback={<Plus class="h-4 w-4" />}>
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              {isConnecting() ? <T>Connecting...</T> : <T>Add workspace</T>}
            </Button>
          </div>
        </Show>
      </Show>

      <SlackMCPGuide />
    </div>
  )
}

export default AppsTabContent
