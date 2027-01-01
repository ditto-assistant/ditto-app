import {
  ignoreHeldEnter,
  restoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { registerSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import type { InfiniteData } from "@tanstack/solid-query"
import { useSearchParams } from "@solidjs/router"
import {
  abandonedComposioReconnectSlugs,
  cancelPendingComposioAppConnection,
  isSavedComposioConnection,
  markComposioAuthorizationReturned,
  pendingComposioAppConnect,
  pendingComposioAppReconnect,
  releaseComposioAuthorization,
  removePendingComposioConnection,
} from "@/hooks/useComposioConnectionCompletion"
import {
  FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH,
  FLAG_GSC_CONNECTOR_RECOVERY,
} from "@/api/features"
import {
  bindDesktopComposioConnection,
  GSC_CONNECTOR_SLUG,
} from "@/lib/desktopComposioConnect"
import ConnectionAccountIdentity, {
  connectionAccountName,
  maskEmail,
} from "./ConnectionAccountIdentity"
import CatalogCategoryPicker from "./CatalogCategoryPicker"
import { createAppRecommendationFilter } from "./appRecommendations"
import { useAppRecommendations } from "@/hooks/useAppRecommendations"
import { useFeature } from "@/hooks/useFeatures"
import NativeAppConnectionDialog from "./NativeAppConnectionDialog"
import { isBuiltInNativeApp, nativeAppConnectAccess } from "@/api/nativeApps"
import { internalNativeAppIdFromSlug } from "@/lib/appPageRoutes"
import {
  completeNativeAppCallback,
  useConnectNativeApp,
  useNativeApps,
} from "@/hooks/useNativeApps"
import {
  ArrowDownAZ,
  BrainCircuit,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  Clock3,
  Code2,
  Database,
  ExternalLink,
  Files,
  Github,
  Grid2X2,
  Headphones,
  Landmark,
  List,
  ListChecks,
  Loader2,
  type LucideProps,
  Megaphone,
  MessageSquareText,
  PanelsTopLeft,
  Pencil,
  Plus,
  Shapes,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Tags,
  TrendingUp,
  Unplug,
  Users,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { deepData, queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { notifyError, sendErrorFeedback } from "@/lib/errors"
import type { NotifyErrorOptions } from "@/lib/errors/notifyError"
import {
  completeComposioConnection,
  type ComposioApp,
  type ComposioAppConnectionStatus,
  type ComposioAppsResponse,
  type ComposioCatalogSort,
  type ComposioConnection,
} from "@/api/composio"
import {
  useCheckComposioConnection,
  useComposioApps,
  useConnectComposioApp,
  useDisconnectComposioApp,
  useSetComposioDefaultConnection,
  useUpdateComposioConnectionAlias,
} from "@/hooks/useComposioApps"
import {
  clearComposioCallbackParam,
  type ComposioConnectWindow,
  isComposioCallbackPage,
  matchesComposioConnectSlug,
  normalizeConnectSlug,
  onComposioConnectionComplete,
  openComposioConnectPopup,
  resumeComposioBundleRun,
  signalComposioConnectionComplete,
} from "@/lib/composioConnectFlow"
import { closeConnectionWindow } from "@/lib/connectionWindow"
import { appConnectionIssue } from "./connectionIssue"
import { isGoogleWorkspaceSlug } from "./googleWorkspace"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import { AppInstallStep } from "./AppInstallStep"
import AppIcon from "./AppIcon"
import { nativeAppIconURL, TEAMSNAP_ICON_URL } from "./nativeAppBranding"
import {
  SettingsAppRow,
  type SettingsAppStatus,
  SettingsAppStatusPill,
} from "../modals/Settings/SettingsAppShell"
import ConnectorLogo from "../connectors/ConnectorLogo"
import { AccountReach } from "./ConnectionReach"
import { DirectorySearch } from "../files/DirectorySearch"
import "../shell/StudioDirectories.css"
import "../shell/StudioConnections.css"
import {
  CATALOG_SEARCH_MISS,
  catalogSearchRank,
  catalogVendorKey,
  compareCatalogSearchResults,
  isUnmatchableCatalogQuery,
  presentComposioApp,
  requiresStrictCatalogSearchFilter,
} from "./catalogPresentation"
import { Button } from "../ui/button"
import { InfiniteListSentinel } from "../ui/InfiniteListSentinel"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu"
import { Skeleton } from "../ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog"
import type { JSX } from "@solidjs/web"

export type ConnectionDirectoryView = "connected" | "browse" | "attention"
type CatalogView = "list" | "cards"
type StatusFilter = "" | ComposioAppConnectionStatus
type CatalogIcon = Component<LucideProps>

export type NativeCatalogApp = {
  /** Catalog services already covered by this native connection. */
  recommendationSlugs?: string[]
  slug: string
  name: string
  description: string
  categories: string[]
  logoKey?: string
  /** A logo served by the API (a branded connector's), drawn before any bundled mark. */
  logoUrl?: string
  connected: boolean
  status?: SettingsAppStatus
  /**
   * This row groups services that also have their own rows. Its issue is fixed
   * by reviewing those services, not by reconnecting this row.
   */
  groupsServices?: boolean
  /**
   * Catalog apps that this row stands for. Browsing lists only this row, first.
   * A search, and the list of apps that need attention, name each service.
   */
  foldedSlugs?: readonly string[]
  /** The folded app that is this row under another name: never listed. */
  sameAsSlug?: string
  /** The app's own icon image. */
  iconUrl?: string
  /** A drawn icon. A component, so refreshing the list keeps the row's icon. */
  icon?: Component
  onManage?: () => void
  onConnect?: () => void
  /**
   * What a `?connect=<slug>&connectSource=ditto` link runs instead of
   * onManage, for apps whose connect is a single sign-in (official MCP apps).
   * Unset means the link opens the app's manager.
   */
  onLinkConnect?: () => void
  connecting?: boolean
  checkConnection?: boolean
  /** Native account management can remain available after rollout is paused. */
  manageOnly?: boolean
  /** Ditto holds the credential, or none is needed: nothing to set up. */
  builtIn?: boolean
  /**
   * Skills the vendor publishes for this app (DITTO-1580). An offer next to
   * the app, never a step in connecting it.
   */
  skills?: {
    vendor: string
    installed: boolean
    onAdd: () => void
  }
}

const VIEW_STORAGE_KEY = "apps:catalog-view"
const PAGE_SIZE = 50

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "connected", label: "Connected" },
  { value: "needs_attention", label: "Needs attention" },
  { value: "connecting", label: "Connecting" },
  { value: "available", label: "Available" },
]

const SORT_OPTIONS: {
  value: ComposioCatalogSort
  label: string
  icon: CatalogIcon
}[] = [
  { value: "popular", label: "Popular", icon: TrendingUp },
  { value: "recently_updated", label: "Recently updated", icon: Clock3 },
  { value: "alphabetical", label: "A–Z", icon: ArrowDownAZ },
]

const readView = (): CatalogView => {
  if (typeof window === "undefined") return "list"
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === "cards" ? "cards" : "list"
  } catch {
    return "list"
  }
}

type CatalogFilterOption = {
  value: string
  label: string
  icon?: CatalogIcon
}

const categoryIcon = (category: string): CatalogIcon => {
  const value = category.toLocaleLowerCase()
  const includes = (...terms: string[]) =>
    terms.some((term) => value.includes(term))

  if (!value) return Shapes
  if (includes("artificial intelligence", "ai ", "ai agents", "assistant"))
    return BrainCircuit
  if (includes("sales", "crm")) return BriefcaseBusiness
  if (includes("marketing", "advertis")) return Megaphone
  if (includes("communication", "email", "chat", "messaging"))
    return MessageSquareText
  if (includes("productivity", "project", "task", "workflow")) return ListChecks
  if (includes("content", "file", "document", "notes")) return Files
  if (includes("commerce", "payment", "e-commerce", "ecommerce"))
    return ShoppingCart
  if (includes("support", "customer service")) return Headphones
  if (includes("developer", "code", "devops", "app builder")) return Code2
  if (includes("data", "analytics", "dashboard"))
    return ChartNoAxesColumnIncreasing
  if (includes("database", "storage")) return Database
  if (includes("human resources", "recruit", "hr ")) return Users
  if (includes("finance", "accounting", "tax")) return Landmark
  if (includes("security", "identity", "it operations")) return ShieldCheck
  if (includes("website", "app building", "website builder"))
    return PanelsTopLeft
  if (includes("calendar", "scheduling", "booking")) return CalendarDays
  if (includes("lifestyle", "fitness", "gaming", "entertainment"))
    return Sparkles
  return Tags
}

const isPendingConnection = (connection: ComposioConnection) =>
  connection.status === "INITIATED" || connection.status === "INITIALIZING"

const canReconnectConnection = (connection: ComposioConnection) =>
  Boolean(connection.needsReconnect) ||
  ["EXPIRED", "FAILED", "INACTIVE", "REVOKED"].includes(connection.status)

const hasAbandonedReconnect = (uid: string | undefined, app: ComposioApp) => {
  if (app.connectionStatus !== "connecting") return false
  const reconnectAttempt = uid
    ? pendingComposioAppReconnect(uid, app.slug)
    : undefined
  if (reconnectAttempt) return !reconnectAttempt.verifying
  const connectAttempt = uid
    ? pendingComposioAppConnect(uid, app.slug)
    : undefined
  return (
    (!connectAttempt || connectAttempt.notFinished) &&
    app.connections.some(
      (connection) =>
        canReconnectConnection(connection) ||
        (isPendingConnection(connection) &&
          isSavedComposioConnection(uid, connection))
    )
  )
}

/** Why the last thing tried in the account manager didn't work. */
type ManagerFailure = {
  slug: string
  /** The account it was tried on; absent when adding a new one. */
  connectionId?: string
  title: string
  message?: string
  sendFeedback?: () => void
}

type ActiveConnectionPopup = {
  connectionId: string
  slug: string
  pollTimer: number
  cleanupListeners?: () => void
  popup?: ComposioConnectWindow
  verifyReconnect?: () => void
}

const CatalogFilterMenu: Component<{
  label: string
  value: string
  options: CatalogFilterOption[]
  onChange: (value: string) => void
  class?: string
}> = (props) => {
  const selectedOption = () =>
    props.options.find((option) => option.value === props.value) ??
    props.options[0]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={props.label}
        class={cn(
          "group flex h-11 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring data-[expanded]:bg-accent/50",
          props.class
        )}
      >
        <span class="flex min-w-0 items-center gap-2">
          <Show when={selectedOption()?.icon} keyed>
            {(Icon) => (
              <Icon
                class="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            )}
          </Show>
          <span class="truncate">{selectedOption()?.label}</span>
        </span>
        <ChevronDown
          class="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[expanded]:rotate-180"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="w-[min(20rem,calc(100vw-2rem))] max-h-80">
        <DropdownMenuRadioGroup
          value={props.value}
          onChange={(value) => props.onChange(value as string)}
        >
          <For each={props.options}>
            {(option) => (
              <DropdownMenuRadioItem value={option.value} closeOnSelect>
                <span class="flex min-w-0 items-center gap-2">
                  <Show when={option.icon} keyed>
                    {(Icon) => (
                      <Icon
                        class="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </Show>
                  <span class="truncate">{option.label}</span>
                </span>
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const settingsAppStatus = (
  status: ComposioAppConnectionStatus
): SettingsAppStatus => {
  if (status === "needs_attention") return "attention"
  if (status === "connecting") return "pending"
  return status === "connected" ? "connected" : "available"
}

const AppStatus: Component<{
  status: ComposioAppConnectionStatus
  compact?: boolean
}> = (props) => (
  <SettingsAppStatusPill
    status={settingsAppStatus(props.status)}
    compact={props.compact}
    availableLabel={<T>Available</T>}
  />
)

export const AppCatalog: Component<{
  nativeApps?: NativeCatalogApp[]
  onManageChatApp?: (appId: string) => void
  openNativeAppId?: string
  onCloseNativeApp?: () => void
  routeAppId?: string
  onOpenRouteApp?: (appId: string) => void
  onCloseRouteApp?: () => void
  onInvalidRouteApp?: () => void
  onComposioGoogleConnected?: () => void
  embedded?: boolean
  connectionDirectory?: boolean
  nativePending?: boolean
  nativeError?: boolean
  onRetryNative?: () => void
  onDirectoryViewChange?: (view: ConnectionDirectoryView) => void
  /**
   * Open the account manager for this app, which the catalog itself may not
   * list. Kept live by the caller, so the dialog follows a reconnect.
   */
  manageApp?: ComposioApp
  onCloseManageApp?: () => void
}> = (props) => {
  const t = useT()
  const { user: authUser } = useAuth()
  const ownedAppsQuery = useNativeApps()
  const ownedAppsData = useRetainedQueryData({
    get isSuccess() {
      return ownedAppsQuery.isSuccess && !ownedAppsQuery.isPlaceholderData
    },
    get data() {
      return queryData(ownedAppsQuery)
    },
    get error() {
      return ownedAppsQuery.error
    },
  })
  const ownedConnect = useConnectNativeApp()
  const openRouteApp = createMemo(() => props.onOpenRouteApp)
  const closeRouteApp = createMemo(() => props.onCloseRouteApp)
  const invalidRouteApp = createMemo(() => props.onInvalidRouteApp)
  const [ownedAppId, setOwnedAppIdRaw] = createSignal("")
  const setOwnedAppId = (next: string, options?: { syncRoute?: boolean }) => {
    setOwnedAppIdRaw(next)
    if (options?.syncRoute === false) return
    if (next) untrack(openRouteApp)?.(next)
    else untrack(closeRouteApp)?.()
  }
  onSettled(() => {
    completeNativeAppCallback()
  })
  const teamSnapOneNotice: NativeCatalogApp = {
    slug: "teamsnap-one",
    name: "TeamSnap ONE",
    get description() {
      return t(
        msg(
          "Not available in Ditto yet. Support for TeamSnap ONE is being confirmed."
        )
      )
    },
    categories: ["Sports"],
    iconUrl: TEAMSNAP_ICON_URL,
    connected: false,
    status: "coming-soon",
  }
  const [nativeAppsStore] = createStore<NativeCatalogApp[]>(
    () => [
      ...(props.nativeApps ?? []).map((entry) => {
        if (entry.slug !== "groupme") return entry
        const account = ownedAppsData()?.apps.find(
          (app) => app.id === "groupme"
        )
        if (!account) return entry
        const connected =
          entry.connected || account.connectionStatus === "connected"
        const attention =
          entry.status === "attention" ||
          account.statusUnavailable ||
          account.connectionStatus === "needs_attention"
        return {
          ...entry,
          connected,
          status: attention
            ? ("attention" as const)
            : connected
              ? ("connected" as const)
              : account.connectionStatus === "connecting"
                ? ("pending" as const)
                : entry.status,
        }
      }),
      ...(ownedAppsData()?.apps ?? [])
        .filter(
          (app) =>
            (app.id !== "groupme" &&
              !app.providers.every(
                (provider) => provider.authModel === "chat_connection"
              )) ||
            !(props.nativeApps ?? []).some(
              (existing) => existing.slug === app.id
            )
        )
        .map((app) => {
          const builtIn = app.enabled && isBuiltInNativeApp(app)
          const next: NativeCatalogApp = {
            slug: app.id,
            name: app.name,
            description: app.description,
            categories: app.categories,
            iconUrl: nativeAppIconURL(app),
            manageOnly: !app.enabled,
            builtIn,
            connected: app.enabled && app.connectionStatus === "connected",
            status: settingsAppStatus(app.connectionStatus),
            connecting: ownedConnect.busyApp() === app.id,
            checkConnection: ownedConnect.checkApp() === app.id,
            // There is no account to manage or connect when Ditto holds the
            // credential, even if a provider advertises a connect flow.
            onManage: builtIn ? undefined : () => setOwnedAppId(app.id),
            onConnect:
              app.enabled &&
              !builtIn &&
              app.providers.some((provider) => provider.canConnect)
                ? () => {
                    const provider = app.providers.find(
                      (item) => item.canConnect
                    )
                    if (provider?.supportedAccess?.includes("read_write")) {
                      setOwnedAppId(app.id)
                    } else if (provider)
                      void ownedConnect.connect(
                        app.id,
                        provider.id,
                        nativeAppConnectAccess(provider)
                      )
                  }
                : undefined,
          }
          return next
        }),
      // Discovery metadata only. ONE has no adapter, account, tools, entitlement
      // or action, and follows the same current-user rollout as Classic.
      ...((ownedAppsData()?.apps ?? []).some(
        (app) => app.id === "teamsnap" && app.enabled
      )
        ? [teamSnapOneNotice]
        : []),
    ],
    [],
    { key: "slug" }
  )
  const allNativeApps = () => nativeAppsStore
  const nativeVendorKeys = createMemo(
    () =>
      new Set(
        allNativeApps()
          .filter((app) => app.status !== "coming-soon" && !app.manageOnly)
          .map((app) => catalogVendorKey(app.name))
      )
  )
  const { showConfirmationDialog } = useConfirmationDialog()
  const [searchInput, setSearchInput] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [status, setStatus] = createSignal<StatusFilter>("")
  const [category, setCategory] = createSignal("")
  const gscRecovery = useFeature(FLAG_GSC_CONNECTOR_RECOVERY)
  const desktopSystemBrowserOAuth = useFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const [suggested, setSuggested] = createSignal(false)
  const recommendations = useAppRecommendations(
    () => !!props.connectionDirectory && suggested()
  )
  const recommendationData = useRetainedQueryData(recommendations)
  const visibleAppRecommendations = createAppRecommendationFilter()
  const [sort, setSort] = createSignal<ComposioCatalogSort>("popular")
  const [featured, setFeatured] = createSignal(false)
  const [storedView, setViewSignal] = createSignal<CatalogView>(readView())
  const view = (): CatalogView =>
    props.connectionDirectory ? "list" : storedView()
  const directoryView = (): ConnectionDirectoryView =>
    status() === "needs_attention"
      ? "attention"
      : status() === "connected"
        ? "connected"
        : "browse"
  const setDirectoryView = (value: ConnectionDirectoryView) => {
    setSuggested(false)
    setStatus(
      value === "browse"
        ? ""
        : value === "attention"
          ? "needs_attention"
          : "connected"
    )
    props.onDirectoryViewChange?.(value)
  }
  // The reconciled view must not mutate shared query-cache objects.
  const copyLinkedApp = (app: ComposioApp): ComposioApp =>
    JSON.parse(JSON.stringify(presentComposioApp(app)))
  const [linkedAppState, setLinkedAppState] = createStore<{
    app?: ComposioApp
  }>({})
  const linkedApp = () => linkedAppState.app
  const setLinkedApp = (app: ComposioApp | undefined) => {
    setLinkedAppState((state) => {
      state.app = app
    })
  }
  const [managedAppSlug, setManagedAppSlugRaw] = createSignal<string>()
  // Notices wait while a dialog is open, so a failure in the account manager
  // looked like nothing had happened until it was closed. The manager shows
  // its own failures, beside the account they belong to (DITTO-4093,
  // DITTO-3910).
  const [managerFailure, setManagerFailure] = createSignal<ManagerFailure>()
  const isManaging = (app: ComposioApp) =>
    matchesComposioConnectSlug(app.slug, managedAppSlug() ?? "")
  /** A failure with nothing to look up: its own words are the whole story. */
  const tellFailure = (
    app: ComposioApp,
    connection: ComposioConnection | undefined,
    title: string
  ) => {
    if (untrack(() => isManaging(app)))
      setManagerFailure({
        slug: app.slug,
        connectionId: connection?.id,
        title,
      })
    else toast.error(title)
  }
  /** A failed request: also kept in the notification history. */
  const reportFailure = (
    app: ComposioApp,
    connection: ComposioConnection | undefined,
    error: unknown,
    options: NotifyErrorOptions
  ) => {
    const failure = notifyError(error, t, options)
    if (!untrack(() => isManaging(app))) return
    setManagerFailure({
      slug: app.slug,
      connectionId: connection?.id,
      title: failure.title,
      message: failure.message,
      sendFeedback: failure.reportable
        ? () => {
            // The report is drafted in chat, behind this dialog.
            setManagedAppSlug(undefined)
            sendErrorFeedback(failure, t, options.where)
          }
        : undefined,
    })
  }
  const setManagedAppSlug = (
    next: string | undefined,
    options?: { syncRoute?: boolean }
  ) => {
    setManagedAppSlugRaw(next)
    if (!next) setManagerFailure(undefined)
    if (!next) untrack(() => props.onCloseManageApp?.())
    if (options?.syncRoute === false) return
    if (next) untrack(openRouteApp)?.(next)
    else untrack(closeRouteApp)?.()
  }
  // The caller's app can leave its list while its manager is open. With nothing
  // left to show, tell the caller it closed, or the app's return reopens it.
  let openedByCaller = false
  createEffect(
    () => props.manageApp?.slug,
    (slug) => {
      if (slug) {
        openedByCaller = true
        setManagedAppSlug(slug, { syncRoute: false })
      } else if (openedByCaller) {
        openedByCaller = false
        if (untrack(() => managedAppSlug() && !managedApp()))
          setManagedAppSlug(undefined, { syncRoute: false })
      }
    }
  )
  const [reviewApp, setReviewApp] = createSignal<ComposioApp>()
  // eslint-disable-next-line no-unassigned-vars -- Solid assigns the DOM ref.
  let connectionReview: HTMLElement | undefined
  let filters: HTMLDivElement | undefined
  const directorySearch = () =>
    filters?.querySelector<HTMLInputElement>('input[type="search"]')
  let reviewTrigger: HTMLElement | undefined
  const dismissReviewPanel = (keyboard = false) => {
    const trigger = reviewTrigger
    reviewTrigger = undefined
    setReviewApp(undefined)
    queueMicrotask(() => {
      if (!filters?.isConnected || filters.closest("[hidden], [inert]")) return
      // Changing the directory filter can remove the button that opened the panel.
      if (trigger?.isConnected && trigger !== document.body) {
        restoreFocusIfDropped(trigger)
      } else if (keyboard) {
        // Focusing a text field on a tap can bring up the software keyboard.
        restoreFocusIfDropped(directorySearch())
      }
    })
  }
  let routeOpenedReviewSlug = ""
  let dismissedRouteReviewSlug = ""
  const closeReview = (keyboard = false) => {
    const currentReview = reviewApp()
    const uid = authUser()?.uid
    if (gscRecovery() && uid && currentReview?.slug === GSC_CONNECTOR_SLUG) {
      let pendingId: string | undefined
      if (activeConnectionPopup?.slug === GSC_CONNECTOR_SLUG) {
        pendingId = activeConnectionPopup.connectionId
        window.clearInterval(activeConnectionPopup.pollTimer)
        activeConnectionPopup.cleanupListeners?.()
        activeConnectionPopup.popup?.close()
        activeConnectionPopup = undefined
      }
      pendingId ??=
        pendingComposioAppConnect(uid, GSC_CONNECTOR_SLUG)?.id ??
        currentReview.connections.find(
          (connection) =>
            connection.status === "INITIATED" ||
            connection.status === "INITIALIZING"
        )?.id
      if (pendingId) {
        void cancelPendingComposioAppConnection(
          uid,
          GSC_CONNECTOR_SLUG,
          pendingId
        ).then((outcome) => {
          if (outcome === "failed") {
            toast.error(
              t(
                msg(
                  "Couldn't cancel the pending {{name}} connection. Try again."
                ),
                { name: currentReview.name }
              )
            )
          }
          refreshCatalogs()
        })
      }
    }
    dismissConnectRequest()
    if (routeOpenedReviewSlug) {
      dismissedRouteReviewSlug = routeOpenedReviewSlug
      routeOpenedReviewSlug = ""
      untrack(closeRouteApp)?.()
    }
    dismissReviewPanel(keyboard)
  }
  // The panel handles Escape itself while focus is inside it. Cancelling a
  // sign-in removes the pressed button, and focus with it, so Escape then
  // reaches Settings: close the panel there too (DITTO-4458).
  createEffect(
    () => !!reviewApp(),
    (open) => {
      if (!open) return
      return registerSettingsEscapeStep(() => closeReview(true))
    }
  )
  const reviewConnection = (app: ComposioApp) => {
    reviewTrigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined
    setReviewApp(snapshot(app))
    queueMicrotask(() => {
      connectionReview?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      })
      connectionReview?.focus({ preventScroll: true })
    })
  }
  createEffect(
    () => authUser()?.uid,
    () => {
      setReviewApp(undefined)
    }
  )

  createEffect(searchInput, (value) => {
    const timer = window.setTimeout(() => setQuery(value.trim()), 250)
    return () => window.clearTimeout(timer)
  })
  // Searching for another app puts this one's details away: its "Continue"
  // button would otherwise sit above results it has nothing to do with
  // (DITTO-3107). Focus stays in the search field. A sign-in under way keeps
  // its details, because they hold the way to finish or cancel it.
  createEffect(query, (searched) => {
    const app = untrack(reviewApp)
    if (!app || !searched || untrack(connectRequest)) return
    if (catalogSearchRank(app, searched) !== CATALOG_SEARCH_MISS) return
    const uid = untrack(() => authUser()?.uid)
    const starting = untrack(
      () => connect.isPending && connect.variables?.slug === app.slug
    )
    if (starting) return
    if (uid && pendingComposioAppConnect(uid, app.slug)) return
    // Tab can reach the panel before the debounced search settles.
    const hadFocus = connectionReview?.contains(document.activeElement)
    setReviewApp(undefined)
    if (hadFocus) {
      queueMicrotask(() => {
        if (!filters?.isConnected || filters.closest("[hidden], [inert]"))
          return
        restoreFocusIfDropped(directorySearch())
      })
    }
  })

  const catalog = useComposioApps(() => ({
    query: query(),
    status: status() || undefined,
    category: category() || undefined,
    featured: featured() || undefined,
    sort: sort(),
    limit: PAGE_SIZE,
  }))
  // The count is independent of search/category. Unfiltered requests share
  // the existing catalog cache; Connected also fetches filtered problem rows
  // so pagination and search include failed connections, not just healthy ones.
  const attentionCatalog = useComposioApps(() => ({
    status: "needs_attention",
    limit: PAGE_SIZE,
    enabled: !!props.connectionDirectory,
  }))
  const connectedIssues = useComposioApps(() => ({
    query: query(),
    category: category() || undefined,
    status: "needs_attention",
    sort: sort(),
    limit: PAGE_SIZE,
    enabled: !!props.connectionDirectory && directoryView() === "connected",
  }))
  const abandonedReconnectSlugs = createMemo(() => {
    const uid = authUser()?.uid
    return uid && props.connectionDirectory
      ? abandonedComposioReconnectSlugs(uid)
      : []
  })
  const abandonedReconnectLookup = useComposioApps(() => ({
    slugs: abandonedReconnectSlugs(),
    limit: Math.max(abandonedReconnectSlugs().length, 1),
    enabled:
      !!props.connectionDirectory &&
      abandonedReconnectSlugs().length > 0 &&
      !isComposioCallbackPage(),
  }))
  const abandonedReconnectAttentionApps = createMemo<ComposioApp[]>(() => {
    const uid = authUser()?.uid
    const slugs = abandonedReconnectSlugs()
    if (!uid || slugs.length === 0) return []
    const bySlug = new Map<string, ComposioApp>()
    for (const app of queryData(abandonedReconnectLookup)?.pages.flatMap(
      (page) => page.apps
    ) ?? []) {
      if (hasAbandonedReconnect(uid, app)) {
        bySlug.set(app.slug, {
          ...app,
          connectionStatus: "needs_attention",
        })
      }
    }
    return [...bySlug.values()]
  })
  const attentionData = useRetainedQueryData({
    get isSuccess() {
      return attentionCatalog.isSuccess && !attentionCatalog.isPlaceholderData
    },
    get data() {
      return queryData(attentionCatalog)
    },
    get error() {
      return attentionCatalog.error
    },
  })
  const [connectedIssuesKey, setConnectedIssuesKey] = createSignal("")
  const issuesRequestKey = () => JSON.stringify([query(), category(), sort()])
  const [issuesUpdatedAt, setIssuesUpdatedAt] = createSignal(0)
  const issuesData = useRetainedQueryData({
    get isSuccess() {
      return connectedIssues.isSuccess && !connectedIssues.isPlaceholderData
    },
    get data() {
      return queryData(connectedIssues)
    },
    get error() {
      return connectedIssues.error
    },
  })
  createEffect(
    () => ({
      data: queryData(connectedIssues),
      placeholder: connectedIssues.isPlaceholderData,
      key: issuesRequestKey(),
      updatedAt: connectedIssues.dataUpdatedAt,
    }),
    ({ data, placeholder, key, updatedAt }) => {
      if (!data || placeholder) return
      setConnectedIssuesKey(key)
      setIssuesUpdatedAt(updatedAt ?? 0)
    }
  )
  const currentIssuesData = () =>
    connectedIssuesKey() === issuesRequestKey() ? issuesData() : undefined
  const showingConnectedIssues = () =>
    !!props.connectionDirectory && directoryView() === "connected"
  const issuePages = () =>
    showingConnectedIssues() ? (currentIssuesData()?.pages ?? []) : []
  const foldedIntoNative = (slug: string) =>
    allNativeApps().some(
      (native) =>
        // A row that is not listed for attention can't stand for one that is.
        (native.sameAsSlug === slug &&
          (status() !== "needs_attention" || native.status === "attention")) ||
        (!query() &&
          status() !== "needs_attention" &&
          !!native.foldedSlugs?.includes(slug))
    )
  const attentionCount = () => {
    const serverAttentionSlugs = new Set(
      (attentionData()?.pages ?? []).flatMap((page) =>
        page.apps.map((app) => app.slug)
      )
    )
    const extraAbandonedReconnects = abandonedReconnectAttentionApps().filter(
      (app) => !serverAttentionSlugs.has(app.slug)
    ).length
    const sameAsNative = allNativeApps().filter(
      (app) =>
        app.status === "attention" &&
        !!app.sameAsSlug &&
        serverAttentionSlugs.has(app.sameAsSlug)
    ).length
    return (
      (attentionData()?.pages[0]?.total ?? 0) +
      extraAbandonedReconnects -
      sameAsNative +
      // Count every row the filter lists, including a group such as Google
      // Workspace whose services are listed too, so the two always agree.
      allNativeApps().filter((app) => app.status === "attention").length
    )
  }
  const unmatchableQuery = () => isUnmatchableCatalogQuery(query())
  const strictQueryFilter = () => requiresStrictCatalogSearchFilter(query())
  const issueStatusPending = () =>
    !unmatchableQuery() &&
    showingConnectedIssues() &&
    currentIssuesData() === undefined &&
    !connectedIssues.isError
  const issueStatusError = () =>
    !!props.connectionDirectory &&
    (attentionCatalog.isError ||
      (showingConnectedIssues() && connectedIssues.isError))
  let connectedViewButton: HTMLButtonElement | undefined
  let attentionViewButton: HTMLButtonElement | undefined
  createEffect(
    () =>
      props.connectionDirectory &&
      directoryView() === "attention" &&
      attentionData() !== undefined &&
      !attentionCatalog.isError &&
      !props.nativePending &&
      !props.nativeError &&
      attentionCount() === 0,
    (empty) => {
      if (!empty) return
      const restoreFocus =
        document.activeElement === attentionViewButton ||
        document.activeElement === document.body
      setDirectoryView("connected")
      if (restoreFocus) queueMicrotask(() => connectedViewButton?.focus())
    }
  )
  const refreshCatalogs = () => {
    if (suggested()) void recommendations.refetch()
    void catalog.refetch()
    if (connectRequest()) void connectLookup.refetch()
    if (reviewApp()) void reviewLookup.refetch()
    if (!props.connectionDirectory) return
    void attentionCatalog.refetch()
    if (abandonedReconnectSlugs().length > 0) {
      void abandonedReconnectLookup.refetch()
    }
    if (showingConnectedIssues()) void connectedIssues.refetch()
  }
  const retryDirectory = (event: MouseEvent) => {
    // Retry can remove its own banner. Move keyboard focus before refetching.
    if (event.detail === 0) directorySearch()?.focus()
    refreshCatalogs()
  }
  const catalogHasNextPage = () =>
    !unmatchableQuery() && !catalogPending() && catalog.hasNextPage
  const issuesHaveNextPage = () =>
    !unmatchableQuery() &&
    showingConnectedIssues() &&
    connectedIssues.hasNextPage
  const hasNextPage = () =>
    !suggested() && (catalogHasNextPage() || issuesHaveNextPage())
  const fetchingNextPage = () =>
    !suggested() &&
    ((!catalogPending() && catalog.isFetchingNextPage) ||
      (showingConnectedIssues() && connectedIssues.isFetchingNextPage))
  const nextPageError = () =>
    !suggested() &&
    ((catalogHasNextPage() && !!catalog.isFetchNextPageError) ||
      (issuesHaveNextPage() && !!connectedIssues.isFetchNextPageError))
  const loadMore = () => {
    if (suggested()) return
    if (catalogHasNextPage() && !catalog.isFetchingNextPage)
      void catalog.fetchNextPage()
    if (issuesHaveNextPage() && !connectedIssues.isFetchingNextPage)
      void connectedIssues.fetchNextPage()
  }
  createEffect(
    () => authUser()?.uid,
    (uid, previous) => {
      if (uid !== previous) setOwnedAppId("", { syncRoute: false })
    }
  )
  type CatalogSnapshot = {
    uid: string
    key: string
    updatedAt: number
    data: InfiniteData<ComposioAppsResponse>
  }
  const requestKey = () =>
    JSON.stringify([query(), status(), category(), featured(), sort()])
  const [retainedCatalog, setRetainedCatalog] = createSignal<CatalogSnapshot>()
  const liveCatalogSnapshot = createMemo<CatalogSnapshot | undefined>(() => {
    const uid = authUser()?.uid
    if (!uid || !catalog.isSuccess || catalog.isPlaceholderData) {
      return undefined
    }
    const raw = queryData(catalog)
    if (!raw) return undefined
    const detached = snapshot(deepData(raw))
    if (!detached) return undefined
    return {
      uid,
      key: requestKey(),
      updatedAt: catalog.dataUpdatedAt ?? 0,
      data: detached,
    }
  })
  createEffect(
    () => ({
      nextUID: authUser()?.uid,
      error: catalog.error,
      live: liveCatalogSnapshot(),
    }),
    ({ nextUID, error, live }) => {
      const current = untrack(retainedCatalog)
      if (!nextUID || (current && current.uid !== nextUID)) {
        setRetainedCatalog(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetainedCatalog(undefined)
        return
      }
      if (!live) return
      setRetainedCatalog(live)
    }
  )
  const connect = useConnectComposioApp()
  const disconnect = useDisconnectComposioApp()
  const checkConnection = useCheckComposioConnection()
  function handleCheckConnection(
    app: ComposioApp,
    connection: ComposioConnection
  ) {
    setManagerFailure(undefined)
    void checkConnection
      .mutate({ slug: app.slug, connectionId: connection.id })
      .catch((error) =>
        reportFailure(app, connection, error, {
          operation: t(msg("Couldn't check the connection")),
          where: "Apps & services",
          onRetry: () => handleCheckConnection(app, connection),
        })
      )
  }
  const updateAlias = useUpdateComposioConnectionAlias()
  const setDefault = useSetComposioDefaultConnection()
  let activeConnectionPopup: ActiveConnectionPopup | undefined

  const activeCatalogSnapshot = createMemo<CatalogSnapshot | undefined>(() => {
    const live = liveCatalogSnapshot()
    if (live) return live
    const retained = retainedCatalog()
    const uid = authUser()?.uid
    if (!retained || !uid || retained.uid !== uid) return undefined
    if (props.connectionDirectory && retained.key !== requestKey()) {
      return undefined
    }
    return retained
  })
  const currentCatalogData = () => activeCatalogSnapshot()?.data
  const catalogUpdatedAt = () => activeCatalogSnapshot()?.updatedAt ?? 0
  const pages = createMemo(() => currentCatalogData()?.pages ?? [])
  const [appsStore] = createStore<ComposioApp[]>(
    () => {
      const currentQuery = query()
      if (isUnmatchableCatalogQuery(currentQuery)) return []
      const uid = authUser()?.uid
      const normalizeAttention = (app: ComposioApp): ComposioApp =>
        hasAbandonedReconnect(uid, app)
          ? { ...app, connectionStatus: "needs_attention" }
          : app
      const bySlug = new Map<string, ComposioApp>()
      for (const app of issuePages().flatMap((page) => page.apps)) {
        if (app.connectionStatus === "needs_attention")
          bySlug.set(app.slug, app)
      }
      if (
        props.connectionDirectory &&
        (status() === "needs_attention" || showingConnectedIssues())
      ) {
        const currentCategory = category().trim().toLowerCase()
        for (const app of abandonedReconnectAttentionApps()) {
          if (
            currentQuery &&
            catalogSearchRank(app, currentQuery) === CATALOG_SEARCH_MISS
          ) {
            continue
          }
          if (
            currentCategory &&
            !app.categories.some(
              (value) => value.trim().toLowerCase() === currentCategory
            )
          ) {
            continue
          }
          if (!bySlug.has(app.slug)) bySlug.set(app.slug, app)
        }
      }
      // Keep the newest known status when two independently refreshed pages
      // overlap. An older healthy snapshot must not hide a newly reported issue.
      for (const rawApp of pages().flatMap((page) => page.apps)) {
        const app = normalizeAttention(rawApp)
        if (!bySlug.has(app.slug) || catalogUpdatedAt() > issuesUpdatedAt())
          bySlug.set(app.slug, app)
      }
      const strictFilter = requiresStrictCatalogSearchFilter(currentQuery)
      const presented = [...bySlug.values()]
        // The backend omits these. Keep this guard so a stale client cache can
        // never surface a Ditto-internal setup queue to customers.
        .filter((app) => app.connectionStatus !== "setup_required")
        .filter(
          (app) =>
            !props.connectionDirectory ||
            !status() ||
            app.connectionStatus === status() ||
            (showingConnectedIssues() &&
              app.connectionStatus === "needs_attention")
        )
        .map(presentComposioApp)
        // A Composio variant of an app Ditto connects natively ("GitHub MCP")
        // is a duplicate row unless the user connected it (DITTO-1892).
        .filter(
          (app) =>
            app.connections.length > 0 ||
            !nativeVendorKeys().has(catalogVendorKey(app.name))
        )
        .filter(
          (app) =>
            !strictFilter ||
            catalogSearchRank(app, currentQuery) !== CATALOG_SEARCH_MISS
        )

      return currentQuery && !props.connectionDirectory
        ? presented.toSorted((left, right) =>
            compareCatalogSearchResults(currentQuery, left, right)
          )
        : presented
    },
    [],
    { key: "slug" }
  )
  const apps = () => appsStore
  const nativeApps = createMemo(() => {
    return allNativeApps().filter((app) => {
      // A discovery-only entry must not count as connected, an issue, or an
      // available connector when a status filter is active.
      if (app.status === "coming-soon" && status()) return false
      // Same name-first rule as the server's catalog search (DITTO-1888).
      if (catalogSearchRank(app, query()) === CATALOG_SEARCH_MISS) return false
      if (status()) {
        const nativeStatus =
          app.status === "attention"
            ? "needs_attention"
            : app.status === "pending"
              ? "connecting"
              : app.connected
                ? "connected"
                : "available"
        if (
          status() !== nativeStatus &&
          !(showingConnectedIssues() && nativeStatus === "needs_attention")
        )
          return false
      }
      if (
        category() &&
        !app.categories.some(
          (value) =>
            value.trim().toLowerCase() === category().trim().toLowerCase()
        )
      )
        return false
      return true
    })
  })
  const total = createMemo(() => pages()[0]?.total ?? 0)
  // Catalog responses carry the complete taxonomy. Retain it through filtered
  // query transitions so the picker never shrinks to native-only categories.
  const [categories, setCategories] = createSignal<string[]>([])
  let categoriesUID = untrack(() => authUser()?.uid)
  createEffect(
    () => ({ uid: authUser()?.uid, values: pages()[0]?.categories }),
    ({ uid, values }) => {
      if (uid !== categoriesUID) {
        categoriesUID = uid
        setCategories([])
      }
      if (values) setCategories(values)
    }
  )
  const entryCache = new WeakMap<
    object,
    | { kind: "native"; app: NativeCatalogApp }
    | { kind: "composio"; app: ComposioApp }
  >()
  const [suggestedAppsStore] = createStore<ComposioApp[]>(
    () =>
      visibleAppRecommendations(
        authUser()?.uid,
        (recommendations.isError ? [] : (recommendationData()?.apps ?? [])).map(
          presentComposioApp
        ),
        apps(),
        allNativeApps(),
        query(),
        category()
      ).map((app) => ({ ...app })),
    [],
    { key: "slug" }
  )
  const directoryEntries = createMemo(() => {
    const entry = (
      kind: "native" | "composio",
      app: NativeCatalogApp | ComposioApp
    ) => {
      let value = entryCache.get(app)
      if (!value) {
        value =
          kind === "native"
            ? { kind, app: app as NativeCatalogApp }
            : { kind, app: app as ComposioApp }
        entryCache.set(app, value)
      }
      return value
    }
    if (props.connectionDirectory && suggested()) {
      return suggestedAppsStore.map((app) => entry("composio", app))
    }
    const native = nativeApps().map((app) => entry("native", app))
    const composio = apps()
      .filter((app) => !foldedIntoNative(app.slug))
      .map((app) => entry("composio", app))
    // The API ranks the complete catalog before pagination. Keep that order,
    // including renamed apps, and show unranked native entries after it. A row
    // that stands for several catalog apps takes their place at the top.
    const group = (app: { foldedSlugs?: readonly string[] }) =>
      !!app.foldedSlugs?.length
    return props.connectionDirectory
      ? [
          ...native.filter((item) => group(item.app as NativeCatalogApp)),
          ...composio,
          ...native.filter((item) => !group(item.app as NativeCatalogApp)),
        ]
      : [...native, ...composio]
  })
  // A prefix match ("Loom" → Loomio) must not read as "Ditto has Loom".
  const showNoExactMatch = () =>
    !!query() &&
    !searchDebouncing() &&
    !suggested() &&
    !catalogPending() &&
    directoryEntries().length > 0 &&
    !directoryEntries().some(
      (entry) => catalogSearchRank(entry.app, query()) === 0
    )
  const managedApp = createMemo(() => {
    const slug = managedAppSlug() ?? ""
    const linked = linkedApp()
    const requested = props.manageApp
    if (requested && requested.slug === slug)
      return presentComposioApp(requested)
    return (
      (linked?.slug === slug ? linked : undefined) ??
      apps().find((app) => app.slug === slug) ??
      (linked && matchesComposioConnectSlug(linked.slug, slug)
        ? linked
        : undefined) ??
      apps().find((app) => matchesComposioConnectSlug(app.slug, slug))
    )
  })
  const categoryOptions = createMemo<CatalogFilterOption[]>(() => {
    const values = new Map<string, string>()
    // Keep the server's canonical filter value while folding native labels
    // with different casing into the same category.
    for (const raw of [
      ...categories(),
      ...issuePages().flatMap((page) => page.categories),
      ...allNativeApps().flatMap((app) => app.categories),
    ]) {
      const value = raw.trim()
      const key = value.toLowerCase()
      if (key && !values.has(key)) values.set(key, value)
    }
    return [
      { value: "", label: t(msg("All categories")), icon: Shapes },
      ...Array.from(values.values())
        .sort((left, right) => left.localeCompare(right))
        .map((value) => ({
          value,
          label: value
            .replace(/^ai\b/i, "AI")
            .replace(/^./u, (first) => first.toLocaleUpperCase()),
          icon: categoryIcon(value),
        })),
    ]
  })
  const visibleCount = createMemo(() => {
    if (unmatchableQuery()) return 0
    if (suggested() || strictQueryFilter()) return directoryEntries().length
    const issueSlugs = new Set(
      issuePages().flatMap((page) => page.apps.map((app) => app.slug))
    )
    const overlap = new Set(
      pages()
        .flatMap((page) => page.apps)
        .filter((app) => issueSlugs.has(app.slug))
        .map((app) => app.slug)
    ).size
    // Variants the list folds into a native app are in the server total.
    const folded = new Set(
      [...pages(), ...issuePages()]
        .flatMap((page) => page.apps)
        .map(presentComposioApp)
        .filter(
          (app) =>
            foldedIntoNative(app.slug) ||
            (app.connections.length === 0 &&
              nativeVendorKeys().has(catalogVendorKey(app.name)))
        )
        .map((app) => app.slug)
    ).size
    const serverSlugs = new Set(
      pages().flatMap((page) => page.apps.map((app) => app.slug))
    )
    const currentCategory = category().trim().toLowerCase()
    const extraAbandonedCount =
      props.connectionDirectory &&
      (status() === "needs_attention" || showingConnectedIssues())
        ? abandonedReconnectAttentionApps().filter(
            (app) =>
              !serverSlugs.has(app.slug) &&
              !issueSlugs.has(app.slug) &&
              (!query() ||
                catalogSearchRank(app, query()) !== CATALOG_SEARCH_MISS) &&
              (!currentCategory ||
                app.categories.some(
                  (value) => value.trim().toLowerCase() === currentCategory
                ))
          ).length
        : 0
    return (
      total() +
      nativeApps().length +
      (issuePages()[0]?.total ?? 0) +
      extraAbandonedCount -
      overlap -
      folded
    )
  })
  const searchDebouncing = () => searchInput().trim() !== query()
  const catalogPending = () =>
    !unmatchableQuery() &&
    currentCatalogData() === undefined &&
    (catalog.isPending || catalog.isPlaceholderData || !!catalog.isFetching)
  const catalogError = () =>
    !unmatchableQuery() && currentCatalogData() === undefined && catalog.isError
  const initialDirectoryCatalogLoading = () =>
    !!props.connectionDirectory &&
    !suggested() &&
    directoryView() === "browse" &&
    !query() &&
    !category() &&
    catalogPending() &&
    apps().length === 0

  // The URL owns a requested connector until its panel closes. Keep it across
  // reloads; use router navigation so Back/Forward and same-surface links agree.
  const [searchParams, setSearchParams] = useSearchParams()
  const rawConnectRequest = () => searchParams.connect
  const connectSource = () => {
    const value = searchParams.connectSource
    return value === undefined || value === "ditto" || value === "composio"
      ? value
      : "invalid"
  }
  const connectRequest = () =>
    normalizeConnectSlug(
      typeof rawConnectRequest() === "string"
        ? (rawConnectRequest() as string)
        : ""
    )
  const [connectIssue, setConnectIssue] = createSignal<
    "invalid" | "unavailable" | "error"
  >()
  const [openedConnectRequest, setOpenedConnectRequest] = createSignal("")
  const dismissConnectRequest = () => {
    setSearchParams(
      { connect: undefined, connectSource: undefined },
      { replace: true, scroll: false }
    )
  }
  const connectLookup = useComposioApps(() => ({
    slugs: [
      ...new Set([connectRequest(), connectRequest().replace(/-/g, "_")]),
    ],
    limit: 2,
    enabled:
      !!connectRequest() &&
      connectSource() !== "ditto" &&
      connectSource() !== "invalid" &&
      !isComposioCallbackPage(),
  }))
  // A reviewed app and a URL-requested app can differ. Keep their lookups
  // independent, including when filters omit the newly connected row.
  const reviewLookup = useComposioApps(() => ({
    slugs: [
      ...new Set([
        reviewApp()?.slug ?? "",
        reviewApp()?.slug.replace(/-/g, "_") ?? "",
      ]),
    ],
    limit: 2,
    enabled: !!reviewApp() && !isComposioCallbackPage(),
  }))
  createEffect(
    () => {
      const slug = reviewApp()?.slug
      if (
        !slug ||
        !reviewLookup.isSuccess ||
        reviewLookup.isPlaceholderData ||
        reviewLookup.isFetching
      )
        return undefined
      return queryData(reviewLookup)
        ?.pages.flatMap((page) => page.apps)
        .find(
          (app) =>
            matchesComposioConnectSlug(app.slug, slug) &&
            app.connectionStatus === "connected" &&
            app.connections.some(
              (connection) =>
                connection.status === "ACTIVE" && !connection.needsReconnect
            )
        )?.slug
    },
    (slug) => {
      // A returned popup is only a refresh signal, never proof of a grant.
      if (!slug) return
      const requested = untrack(connectRequest)
      if (requested) {
        if (matchesComposioConnectSlug(slug, requested)) {
          setReviewApp(undefined)
          setManagedAppSlug(slug)
        } else {
          // Finishing another review must not consume the URL-owned flow.
          const linked = untrack(() => {
            const app = linkedApp()
            return app ? copyLinkedApp(app) : undefined
          })
          if (linked && matchesComposioConnectSlug(linked.slug, requested)) {
            if (linked.connections.length > 0) {
              setReviewApp(undefined)
              setManagedAppSlug(linked.slug)
            } else setReviewApp(linked)
          } else dismissReviewPanel()
        }
      } else closeReview()
    }
  )
  let connectRequestKey = ""
  createEffect(
    () => ({
      key: JSON.stringify([
        authUser()?.uid,
        rawConnectRequest(),
        connectSource(),
      ]),
      requested: connectRequest(),
      raw: rawConnectRequest(),
      source: connectSource(),
      directory: props.connectionDirectory,
    }),
    ({ key, requested, raw, source, directory }) => {
      if (key === connectRequestKey) return
      const hadRequest =
        connectRequestKey !== "" && untrack(openedConnectRequest) !== ""
      connectRequestKey = key
      setConnectIssue(undefined)
      setOpenedConnectRequest("")
      setLinkedApp(undefined)
      if (hadRequest) {
        setReviewApp(undefined)
        setManagedAppSlug(undefined, { syncRoute: false })
        setOwnedAppId("", { syncRoute: false })
        props.onCloseNativeApp?.()
      }
      if (requested) {
        if (directory) setDirectoryView("browse")
        setSearchInput(requested.replace(/_/g, " "))
      }
      if (raw !== undefined && (!requested || source === "invalid"))
        setConnectIssue("invalid")
    }
  )
  createEffect(
    () => ({
      requested: connectRequest(),
      source: connectSource(),
      opened: openedConnectRequest(),
      lookup: snapshot(deepData(queryData(connectLookup))),
      lookupSuccess: connectLookup.isSuccess,
      lookupPlaceholder: connectLookup.isPlaceholderData,
      lookupError: connectLookup.isError,
      nativePending:
        props.nativePending ||
        ownedAppsQuery.isPending ||
        ownedAppsQuery.isPlaceholderData,
      nativeError: props.nativeError || ownedAppsQuery.isError,
      nativeApps: allNativeApps().map((app) => ({ ...app })),
    }),
    ({
      requested,
      source,
      opened,
      lookup,
      lookupSuccess,
      lookupPlaceholder,
      lookupError,
      nativePending,
      nativeError,
      nativeApps,
    }) => {
      if (!requested || source === "invalid" || isComposioCallbackPage()) return
      if (opened) {
        // A slug lookup may be the manager's only source while filtered or paged
        // results omit it. Keep account edits/disconnects live after opening.
        const linked = untrack(linkedApp)
        if (!linked || !lookupSuccess || lookupPlaceholder) return
        const refreshed = lookup?.pages
          .flatMap((page) => page.apps)
          .find((app) => matchesComposioConnectSlug(app.slug, requested))
        if (refreshed) {
          setLinkedAppState((state) => {
            if (state.app) reconcile(copyLinkedApp(refreshed))(state.app)
          })
        } else {
          setManagedAppSlug(undefined)
          setReviewApp(undefined)
          setLinkedApp(undefined)
          setOpenedConnectRequest("")
          setConnectIssue("unavailable")
        }
        return
      }
      // Chat apps and their feature flags can arrive after the catalog. Resolve
      // the normal directory entry first, never a second OAuth representation.
      if (source !== "composio" && nativePending) return
      const native =
        source === "composio"
          ? undefined
          : nativeApps.find(
              (app) =>
                matchesComposioConnectSlug(app.slug, requested) ||
                (source === "ditto" &&
                  requested === "github" &&
                  app.slug === "__github") ||
                // The native Google account (a run that needs it reconnected
                // links here, DITTO-1968).
                (source === "ditto" &&
                  requested === "google" &&
                  app.slug === "__google")
            )
      if (native) {
        if (!native.onManage || native.status === "coming-soon") {
          setConnectIssue("unavailable")
          return
        }
        setConnectIssue(undefined)
        setOpenedConnectRequest(requested)
        untrack(() => (native.onLinkConnect ?? native.onManage)?.())
        return
      }
      if (source === "ditto") {
        setConnectIssue(nativeError ? "error" : "unavailable")
        return
      }
      if ((source !== "composio" && nativeError) || lookupError) {
        setConnectIssue("error")
        return
      }
      if (!lookupSuccess || lookupPlaceholder) return
      const found = lookup?.pages
        .flatMap((page) => page.apps)
        .find((app) => matchesComposioConnectSlug(app.slug, requested))
      if (!found) {
        setConnectIssue("unavailable")
        return
      }
      setConnectIssue(undefined)
      setOpenedConnectRequest(requested)
      untrack(() => {
        const app = copyLinkedApp(found)
        setLinkedApp(app)
        if (app.connections.length > 0) setManagedAppSlug(app.slug)
        else reviewConnection(app)
      })
    }
  )
  createEffect(
    () => ({
      opened: openedConnectRequest(),
      open:
        props.openNativeAppId ||
        ownedAppId() ||
        managedAppSlug() ||
        reviewApp(),
    }),
    ({ opened, open }) => {
      if (opened && !open) dismissConnectRequest()
    }
  )

  // Hydrate owned native or Composio catalog app detail dialogs from
  // `/settings/apps/:appId` (or `/apps/:appId`) when FLAG_APP_PAGE_URLS is on.
  // Built-in, chat, and branded MCP apps handled directly by AppsTabContent
  // are deferred while native lists load or match so Composio catalog lookups
  // never preempt or invalidate them.
  const routeAppSlug = () => normalizeConnectSlug(props.routeAppId ?? "")
  const isBuiltInRouteApp = () =>
    internalNativeAppIdFromSlug(props.routeAppId ?? "") !== null
  const isNativeCatalogRoute = () => {
    const raw = (props.routeAppId ?? "").trim().toLowerCase()
    const slug = routeAppSlug()
    if (!raw) return false
    return (props.nativeApps ?? []).some((app) => {
      const nativeSlug = app.slug.toLowerCase()
      return (
        nativeSlug === raw ||
        nativeSlug === `mcp-${raw}` ||
        (Boolean(slug) && matchesComposioConnectSlug(app.slug, slug))
      )
    })
  }
  const routeAppLookup = useComposioApps(() => ({
    slugs: [...new Set([routeAppSlug(), routeAppSlug().replace(/-/g, "_")])],
    limit: 2,
    enabled:
      !!routeAppSlug() &&
      !props.nativePending &&
      !isBuiltInRouteApp() &&
      !isNativeCatalogRoute() &&
      !props.openNativeAppId &&
      !rawConnectRequest() &&
      !isComposioCallbackPage(),
  }))
  let prevRouteAppId: string | undefined
  createEffect(
    () => ({
      routeAppId: props.routeAppId,
      routeSlug: routeAppSlug(),
      isBuiltInRoute: isBuiltInRouteApp(),
      isNativeRoute: isNativeCatalogRoute(),
      hasOpenRouteApp: Boolean(openRouteApp()),
      openNative: props.openNativeAppId,
      hasConnectRequest: Boolean(rawConnectRequest()),
      nativePending: Boolean(props.nativePending),
      ownedPending:
        ownedAppsQuery.isPending || ownedAppsQuery.isPlaceholderData,
      ownedError: ownedAppsQuery.isError,
      ownedApps: ownedAppsData()?.apps ?? [],
      lookup: snapshot(deepData(queryData(routeAppLookup))),
      lookupSuccess: routeAppLookup.isSuccess,
      lookupPlaceholder: routeAppLookup.isPlaceholderData,
      lookupFetching: routeAppLookup.isFetching,
      lookupError: routeAppLookup.isError,
    }),
    ({
      routeAppId,
      routeSlug,
      isBuiltInRoute,
      isNativeRoute,
      hasOpenRouteApp,
      openNative,
      hasConnectRequest,
      nativePending,
      ownedPending,
      ownedError,
      ownedApps,
      lookup,
      lookupSuccess,
      lookupPlaceholder,
      lookupFetching,
      lookupError,
    }) => {
      if (hasConnectRequest || isComposioCallbackPage()) return
      if (!routeAppId) {
        if (hasOpenRouteApp && prevRouteAppId) {
          setManagedAppSlug(undefined, { syncRoute: false })
          setOwnedAppId("", { syncRoute: false })
          setLinkedApp(undefined)
          setReviewApp(undefined)
        }
        prevRouteAppId = undefined
        routeOpenedReviewSlug = ""
        dismissedRouteReviewSlug = ""
        return
      }
      if (routeAppId !== prevRouteAppId) {
        routeOpenedReviewSlug = ""
        dismissedRouteReviewSlug = ""
      }
      prevRouteAppId = routeAppId
      if (openNative || isBuiltInRoute || isNativeRoute || nativePending) return
      if (!routeSlug) {
        untrack(invalidRouteApp)?.()
        return
      }
      const matchedOwned = ownedApps.find(
        (app) =>
          app.id.toLowerCase() === routeAppId.trim().toLowerCase() ||
          matchesComposioConnectSlug(app.id, routeSlug)
      )
      if (matchedOwned) {
        setOwnedAppId(matchedOwned.id, { syncRoute: false })
        return
      }
      if (ownedPending || ownedError) return
      if (lookupError) return
      if (!lookupSuccess || lookupPlaceholder || lookupFetching) return
      const found = lookup?.pages
        .flatMap((page) => page.apps)
        .find((app) => matchesComposioConnectSlug(app.slug, routeSlug))
      if (found) {
        const app = copyLinkedApp(found)
        setLinkedApp(app)
        if (app.connections.length > 0) {
          setManagedAppSlug(app.slug, { syncRoute: false })
        } else {
          if (dismissedRouteReviewSlug === routeSlug) return
          routeOpenedReviewSlug = routeSlug
          reviewConnection(app)
        }
        return
      }
      untrack(invalidRouteApp)?.()
    }
  )

  const setView = (next: CatalogView) => {
    setViewSignal(next)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // The preference is optional when storage is unavailable.
    }
  }

  const openAppConnectPopup = (
    app: ComposioApp,
    connection?: ComposioConnection,
    /** The account a failure is shown beside. */
    failedOn = connection
  ) => {
    setManagerFailure(undefined)
    const initiatingUID = authUser()?.uid
    let mintedConnectionId = ""
    let returnedFromCallback = false
    const useDesktopSystemBrowser =
      desktopSystemBrowserOAuth() ||
      (gscRecovery() && app.slug === GSC_CONNECTOR_SLUG && !connection)
    const popup = openComposioConnectPopup(app.slug, {
      closeButtonText: t(msg("Cancel")),
      onReturn: (reason) => {
        if (reason !== "callback") return
        returnedFromCallback = true
        if (initiatingUID && mintedConnectionId) {
          markComposioAuthorizationReturned(initiatingUID, mintedConnectionId)
        }
      },
      ...(useDesktopSystemBrowser
        ? {
            useDesktopSystemBrowser: true,
            onDesktopOpenFailed: () =>
              tellFailure(
                app,
                failedOn,
                t(msg("Couldn't open {{name}} in your browser to sign in."), {
                  name: app.name,
                })
              ),
          }
        : {}),
    })
    if (!popup) {
      tellFailure(
        app,
        failedOn,
        t(msg("Allow pop-ups to connect {{name}}."), { name: app.name })
      )
      return null
    }
    return {
      popup,
      bindReturnedId: (connectionId: string) => {
        mintedConnectionId = connectionId
        if (returnedFromCallback && initiatingUID) {
          markComposioAuthorizationReturned(initiatingUID, connectionId)
        }
      },
    }
  }

  const startConnectInPopup = (
    app: ComposioApp,
    opened: {
      popup: ComposioConnectWindow
      bindReturnedId: (connectionId: string) => void
    },
    alias = "",
    connection?: ComposioConnection,
    /** The account a failure is shown beside. */
    failedOn = connection
  ) => {
    const { popup, bindReturnedId } = opened
    const initiatingUID = authUser()?.uid
    connect
      .mutate({
        slug: app.slug,
        ...(connection
          ? {
              connectionId: connection.id,
              ...(app.slug !== "confluence" ? { verifyReconnect: true } : {}),
            }
          : {}),
        ...(alias.trim() ? { alias: alias.trim() } : {}),
      })
      .then(({ redirectUrl, connectedAccountId }) => {
        bindReturnedId(connectedAccountId)
        bindDesktopComposioConnection(popup, connectedAccountId)
        popup.location.href = redirectUrl

        const flow: ActiveConnectionPopup = {
          connectionId: connectedAccountId,
          slug: app.slug,
          pollTimer: 0,
          popup,
          verifyReconnect:
            connection && app.slug === "confluence"
              ? () => {
                  if (authUser()?.uid === initiatingUID)
                    handleCheckConnection(app, connection)
                }
              : undefined,
        }
        const deadline = Date.now() + 15 * 60_000
        let settled = false
        const settleClosedPopup = () => {
          if (settled) return
          settled = true
          window.clearInterval(flow.pollTimer)
          flow.cleanupListeners?.()
          flow.cleanupListeners = undefined
          releaseComposioAuthorization(
            authUser()?.uid ?? "",
            connectedAccountId
          )
          // COOP can make a still-authorizing popup appear closed. Retain
          // reconnect correlation for its later same-origin callback.
          if (activeConnectionPopup === flow && !connection) {
            activeConnectionPopup = undefined
          }
          // A successful provider callback can close the hosted window before
          // its same-origin storage event reaches this tab. Never delete the
          // new account based only on popup closure: doing so can revoke a
          // completed connection. Refresh status instead; the backend hides
          // genuinely abandoned pending accounts after its bounded timeout.
          refreshCatalogs()
          // Closing a cancelled window is not success. Only the exact-account
          // validator can clear its reconnect warning and notification.
          flow.verifyReconnect?.()
        }
        // Check closure in the capture phase of focus so releasing authorization
        // stops completion polling before focus wake handlers run, and on
        // pagehide so an immediate reload after closing persists `authorizing: false`.
        const onWindowFocus = () => {
          if (popup.closed) settleClosedPopup()
        }
        const onPageHide = () => {
          if (popup.closed) {
            releaseComposioAuthorization(
              authUser()?.uid ?? "",
              connectedAccountId
            )
          }
        }
        window.addEventListener("focus", onWindowFocus, true)
        window.addEventListener("pagehide", onPageHide)
        flow.cleanupListeners = () => {
          window.removeEventListener("focus", onWindowFocus, true)
          window.removeEventListener("pagehide", onPageHide)
        }
        flow.pollTimer = window.setInterval(() => {
          if (!popup.closed && Date.now() < deadline) return
          settleClosedPopup()
        }, 250)
        if (activeConnectionPopup) {
          window.clearInterval(activeConnectionPopup.pollTimer)
          activeConnectionPopup.cleanupListeners?.()
          activeConnectionPopup.popup?.close()
          if (activeConnectionPopup.connectionId !== connectedAccountId) {
            releaseComposioAuthorization(
              authUser()?.uid ?? "",
              activeConnectionPopup.connectionId
            )
          }
        }
        activeConnectionPopup = flow
      })
      // One handler for both a failed request and a failure while handing the
      // window over (navigating a window the user closed meanwhile can throw):
      // as a second `.then` argument it would miss the second, leaving a blank
      // window open, no message, and an unhandled rejection (DITTO-1788).
      .catch((error: unknown) => {
        popup.close()
        if (connection) {
          reportFailure(app, connection, error, {
            operation: t(msg("Couldn't reconnect {{name}}"), {
              name: app.name,
            }),
            where: "Apps › Reconnect",
            id: `composio-reconnect:${connection.id}`,
            onRetry: () => handleConnect(app, "", connection),
          })
          return
        }
        tellFailure(
          app,
          failedOn,
          t(msg("Couldn't start the {{name}} connection."), {
            name: app.name,
          })
        )
      })
  }

  const handleConnect = (
    app: ComposioApp,
    alias = "",
    connection?: ComposioConnection
  ) => {
    // No-auth toolkits are already usable and must never enter Composio's
    // connected-account flow.
    if (app.noAuth || app.connectionStatus === "setup_required") return

    // The window is created inside the click's own call stack so popup blockers
    // recognize it as user-initiated; the async mutation only decides where
    // that already-open window navigates.
    const popup = openAppConnectPopup(app, connection)
    if (!popup) return
    startConnectInPopup(app, popup, alias, connection)
  }

  const handleResumePending = (
    app: ComposioApp,
    connection: ComposioConnection
  ) => {
    if (app.noAuth || app.connectionStatus === "setup_required") return
    const opened = openAppConnectPopup(app, undefined, connection)
    if (!opened) return
    const { popup } = opened
    const uid = authUser()?.uid
    void (async () => {
      if (gscRecovery() && uid && app.slug === GSC_CONNECTOR_SLUG) {
        const outcome = await cancelPendingComposioAppConnection(
          uid,
          app.slug,
          connection.id
        )
        if (outcome === "active") {
          popup.close()
          toast.success(t(msg("{{name}} connected."), { name: app.name }))
          refreshCatalogs()
          return
        }
        if (outcome === "failed") {
          popup.close()
          tellFailure(
            app,
            connection,
            t(msg("Couldn't resume the {{name}} sign-in. Try again."), {
              name: app.name,
            })
          )
          return
        }
        startConnectInPopup(app, opened, "", undefined, connection)
        return
      }
      if (uid) {
        const check = await completeComposioConnection(
          uid,
          app.slug,
          connection.id
        )
        if (check.ok?.status === "active") {
          removePendingComposioConnection(uid, connection.id)
          popup.close()
          toast.success(t(msg("{{name}} connected."), { name: app.name }))
          refreshCatalogs()
          return
        }
        if (check.err) {
          if (hasErrorStatus(check.err, 404)) {
            removePendingComposioConnection(uid, connection.id)
          } else {
            popup.close()
            reportFailure(app, connection, check.err, {
              operation: t(msg("Couldn't resume the {{name}} sign-in"), {
                name: app.name,
              }),
              where: "Apps › Resume sign-in",
              id: `composio-resume:${connection.id}`,
            })
            return
          }
        } else if (check.ok?.status === "finished") {
          removePendingComposioConnection(uid, connection.id)
        } else {
          try {
            await disconnect.mutate({
              slug: app.slug,
              connectionId: connection.id,
            })
          } catch (error: unknown) {
            if (hasErrorStatus(error, 404)) {
              removePendingComposioConnection(uid, connection.id)
            } else {
              popup.close()
              reportFailure(app, connection, error, {
                operation: t(msg("Couldn't resume the {{name}} sign-in"), {
                  name: app.name,
                }),
                where: "Apps › Resume sign-in",
                id: `composio-resume:${connection.id}`,
              })
              return
            }
          }
        }
      }
      startConnectInPopup(app, opened, "", undefined, connection)
    })()
  }

  const handleDisconnect = (
    app: ComposioApp,
    connection: ComposioConnection
  ) => {
    const closeIfLastConnection = () => {
      if (
        app.connections.length <= 1 &&
        matchesComposioConnectSlug(app.slug, managedAppSlug() ?? "")
      ) {
        setManagedAppSlug(undefined)
      }
    }
    const uid = authUser()?.uid
    const cancelPendingConnection = (options?: { isReconnect?: boolean }) => {
      setManagerFailure(undefined)
      if (gscRecovery() && uid && app.slug === GSC_CONNECTOR_SLUG) {
        return cancelPendingComposioAppConnection(
          uid,
          app.slug,
          connection.id
        ).then((outcome) => {
          if (outcome === "failed") {
            tellFailure(
              app,
              connection,
              options?.isReconnect
                ? t(msg("Couldn't disconnect {{name}}. Try again."), {
                    name: app.name,
                  })
                : t(msg("Couldn't cancel the {{name}} sign-in. Try again."), {
                    name: app.name,
                  })
            )
            return
          }
          closeIfLastConnection()
          if (outcome === "active") {
            toast.success(t(msg("{{name}} connected."), { name: app.name }))
          } else if (options?.isReconnect) {
            toast.success(
              t(msg("{{account}} disconnected."), {
                account: privateConnectionName(connection, app.name),
              })
            )
          } else {
            toast.info(
              t(msg("{{name}} sign-in cancelled."), { name: app.name })
            )
          }
          refreshCatalogs()
        })
      }
      return (async () => {
        // Backend POST .../cancel is currently gated to GSC behind
        // gsc_connector_recovery. Verify live completion status first for other
        // connectors so a stale pending catalog row can never delete a grant
        // that finished activating in the background.
        if (uid) {
          const check = await completeComposioConnection(
            uid,
            app.slug,
            connection.id
          )
          if (check.ok?.status === "active") {
            removePendingComposioConnection(uid, connection.id)
            closeIfLastConnection()
            toast.success(t(msg("{{name}} connected."), { name: app.name }))
            refreshCatalogs()
            return
          }
          if (check.err) {
            reportFailure(app, connection, check.err, {
              operation: options?.isReconnect
                ? t(msg("Couldn't disconnect {{name}}"), {
                    name: app.name,
                  })
                : t(msg("Couldn't cancel the {{name}} sign-in"), {
                    name: app.name,
                  }),
              where: options?.isReconnect
                ? "Apps › Disconnect"
                : "Apps › Cancel sign-in",
              id: `composio-disconnect:${connection.id}`,
            })
            return
          }
        }
        try {
          await disconnect.mutate({
            slug: app.slug,
            connectionId: connection.id,
          })
          closeIfLastConnection()
          if (options?.isReconnect) {
            toast.success(
              t(msg("{{account}} disconnected."), {
                account: privateConnectionName(connection, app.name),
              })
            )
          } else {
            toast.info(
              t(msg("{{name}} sign-in cancelled."), { name: app.name })
            )
          }
        } catch (error: unknown) {
          reportFailure(app, connection, error, {
            operation: options?.isReconnect
              ? t(msg("Couldn't disconnect {{name}}"), {
                  name: app.name,
                })
              : t(msg("Couldn't cancel the {{name}} sign-in"), {
                  name: app.name,
                }),
            where: options?.isReconnect
              ? "Apps › Disconnect"
              : "Apps › Cancel sign-in",
            id: `composio-disconnect:${connection.id}`,
          })
        }
      })()
    }
    // Only a first sign-in may be dropped without asking. A saved account being
    // reconnected is pending too, and removing it loses its label and bindings.
    if (
      isPendingConnection(connection) &&
      !isSavedComposioConnection(uid, connection)
    ) {
      void cancelPendingConnection()
      return
    }
    const accountName = privateConnectionName(connection, "this account")
    setManagerFailure(undefined)
    showConfirmationDialog({
      drawerPriority: true,
      title: t(msg("Disconnect {{account}} from {{name}}?"), {
        account: accountName,
        name: app.name,
      }),
      content: t(
        msg(
          "Ditto will no longer be able to use this account. You can reconnect it at any time."
        )
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () =>
        isPendingConnection(connection)
          ? cancelPendingConnection({ isReconnect: true })
          : disconnect
              .mutate({ slug: app.slug, connectionId: connection.id })
              .then(
                () => {
                  closeIfLastConnection()
                  toast.success(
                    t(msg("{{account}} disconnected."), {
                      account: privateConnectionName(connection, app.name),
                    })
                  )
                },
                (error: unknown) =>
                  // Same contract as chat connectors: a reference and Send
                  // feedback, one notification per connection (DITTO-2816).
                  reportFailure(app, connection, error, {
                    operation: t(msg("Couldn't disconnect {{name}}"), {
                      name: app.name,
                    }),
                    where: "Apps › Disconnect",
                    id: `composio-disconnect:${connection.id}`,
                  })
              ),
    })
  }

  onSettled(() => {
    const unsubscribe = onComposioConnectionComplete(
      (completedConnectionId) => {
        if (
          activeConnectionPopup?.verifyReconnect &&
          completedConnectionId !== activeConnectionPopup.connectionId
        ) {
          refreshCatalogs()
          return
        }
        const completedSlug = activeConnectionPopup?.slug
        if (activeConnectionPopup) {
          window.clearInterval(activeConnectionPopup.pollTimer)
          activeConnectionPopup.cleanupListeners?.()
          releaseComposioAuthorization(
            authUser()?.uid ?? "",
            activeConnectionPopup.connectionId
          )
          activeConnectionPopup.verifyReconnect?.()
          activeConnectionPopup = undefined
        }
        refreshCatalogs()
        if (completedSlug && isGoogleWorkspaceSlug(completedSlug)) {
          props.onComposioGoogleConnected?.()
        }
      }
    )
    const cleanup = () => {
      unsubscribe()
      if (!activeConnectionPopup) return
      window.clearInterval(activeConnectionPopup.pollTimer)
      activeConnectionPopup.cleanupListeners?.()
      if (activeConnectionPopup.popup?.closed) {
        releaseComposioAuthorization(
          authUser()?.uid ?? "",
          activeConnectionPopup.connectionId
        )
      }
    }

    if (!isComposioCallbackPage()) return cleanup

    // This page load is the tail of a hosted flow, running inside the popup.
    // Tell the opener, drop the marker so a refresh cannot replay it, then ask
    // the bundle runner whether this window still owes another hosted flow.
    // Only this window can answer that: once the popup reaches the provider,
    // Cross-Origin-Opener-Policy stops the opener from navigating or closing
    // it. The shell renders this surface only when signed in, so the client
    // here can mint the next link.
    signalComposioConnectionComplete()
    clearComposioCallbackParam()
    void resumeComposioBundleRun({
      mintLink: async (slug, run) => {
        const { redirectUrl } = await connect.mutate({
          slug,
          bundleRun: run.startedAt,
        })
        return redirectUrl
      },
      navigate: (url) => {
        window.location.href = url
      },
      close: () => closeConnectionWindow(),
    }).then((run) => {
      if (!run) closeConnectionWindow()
      refreshCatalogs()
    })
    return cleanup
  })

  return (
    <section
      class="space-y-4 studio-catalog"
      data-directory={props.connectionDirectory ? "true" : undefined}
      data-view={props.connectionDirectory ? "directory" : view()}
      aria-label={
        props.connectionDirectory ? t(msg("Connection directory")) : undefined
      }
      aria-labelledby={
        props.connectionDirectory ? undefined : "app-catalog-heading"
      }
    >
      <AccountReach />
      <Show when={rawConnectRequest() !== undefined && !openedConnectRequest()}>
        <div
          class="rounded-xl border border-border p-4 space-y-3"
          role={connectIssue() ? "alert" : "status"}
          data-testid="connector-deep-link-status"
        >
          <p>
            {connectIssue() === "invalid" ? (
              <T>Check the connection link and try again.</T>
            ) : connectIssue() === "unavailable" ? (
              <T>
                This connection isn't available for your account. Browse Apps
                &amp; services to choose another.
              </T>
            ) : connectIssue() === "error" ? (
              <T>Couldn't load this connection. Try again.</T>
            ) : (
              <T>Loading connection…</T>
            )}
          </p>
          <Show when={connectIssue() === "error"}>
            <Button
              variant="outline"
              class="min-h-11"
              onClick={() => {
                props.onRetryNative?.()
                void ownedAppsQuery.refetch()
                void connectLookup.refetch()
              }}
            >
              <T>Try again</T>
            </Button>
          </Show>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={(event) => {
              setSearchInput("")
              setCategory("")
              if (props.connectionDirectory) setDirectoryView("browse")
              dismissConnectRequest()
              if (event.detail === 0) directorySearch()?.focus()
            }}
          >
            <T>Browse apps &amp; services</T>
          </Button>
        </div>
      </Show>

      <Show when={ownedAppsQuery.isError}>
        <div
          class="flex flex-wrap items-center justify-between gap-3"
          role="alert"
        >
          <p class="text-sm text-muted-foreground">
            <T>Some app connections couldn't be refreshed.</T>
          </p>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() => void ownedAppsQuery.refetch()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={!props.connectionDirectory}>
        <header class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div class="space-y-1">
            <h2
              id="app-catalog-heading"
              class="text-lg font-semibold tracking-tight"
            >
              <Show when={props.embedded} fallback={<T>Apps</T>}>
                <T>App catalog</T>
              </Show>
            </h2>
            <p class="max-w-2xl text-sm text-muted-foreground">
              <Show
                when={props.embedded}
                fallback={
                  <T>
                    Connect the services you use so Ditto can work with your
                    apps and accounts.
                  </T>
                }
              >
                <T>
                  Connect more services, then ask Ditto to work across them.
                </T>
              </Show>
            </p>
          </div>
          <div
            class="inline-flex w-fit rounded-md border border-border bg-muted/40 p-0.5"
            role="radiogroup"
            aria-label={t(msg("Catalog view"))}
          >
            <button
              type="button"
              role="radio"
              aria-checked={view() === "list" ? "true" : "false"}
              aria-label={t(msg("List view"))}
              onClick={() => setView("list")}
              class={cn(
                "flex h-9 min-w-11 items-center justify-center rounded px-2 text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view() === "list" && "bg-background text-foreground shadow-xs"
              )}
            >
              <List class="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={view() === "cards" ? "true" : "false"}
              aria-label={t(msg("Card view"))}
              onClick={() => setView("cards")}
              class={cn(
                "flex h-9 min-w-11 items-center justify-center rounded px-2 text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view() === "cards" && "bg-background text-foreground shadow-xs"
              )}
            >
              <Grid2X2 class="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>
      </Show>

      <div
        ref={filters}
        class="connection-filters flex flex-col gap-2 sm:flex-row sm:flex-wrap xl:flex-nowrap"
      >
        <DirectorySearch
          value={searchInput()}
          onInput={setSearchInput}
          ariaLabel={
            props.connectionDirectory
              ? t(msg("Search connections"))
              : t(msg("Search apps"))
          }
          placeholder={
            props.connectionDirectory
              ? t(msg("Search apps to connect…"))
              : t(msg("Search thousands of apps…"))
          }
          class="min-w-0 flex-1"
        />
        <Show when={props.connectionDirectory}>
          <CatalogCategoryPicker
            value={category()}
            options={categoryOptions()}
            onChange={setCategory}
          />
        </Show>
        <Show when={!props.connectionDirectory}>
          <Button
            variant={featured() ? "secondary" : "outline"}
            class="h-11 shrink-0 justify-center px-3 sm:min-w-28"
            aria-pressed={featured() ? "true" : "false"}
            onClick={() => setFeatured((value) => !value)}
          >
            <Star
              class={cn("h-4 w-4", featured() && "fill-current")}
              aria-hidden="true"
            />
            <T>Featured</T>
          </Button>
          <CatalogFilterMenu
            label={t(msg("Sort apps"))}
            value={sort()}
            options={SORT_OPTIONS}
            onChange={(value) => setSort(value as ComposioCatalogSort)}
            class="sm:w-44"
          />
          <CatalogFilterMenu
            label={t(msg("Connection status"))}
            value={status()}
            options={STATUS_OPTIONS}
            onChange={(value) => setStatus(value as StatusFilter)}
            class="sm:w-44"
          />
        </Show>
        <Show when={!props.connectionDirectory}>
          <CatalogFilterMenu
            label={t(msg("App category"))}
            value={category()}
            options={categoryOptions()}
            onChange={setCategory}
            class="sm:w-56"
          />
        </Show>
      </div>

      <Show when={props.connectionDirectory}>
        <div
          class="connector-status-pills flex flex-wrap gap-2"
          role="group"
          aria-label={t(msg("Connection views"))}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter" && event.repeat) event.preventDefault()
          }}
        >
          <For
            each={
              [
                { id: "browse", label: t(msg("All apps")) },
                { id: "connected", label: t(msg("Connected")) },
              ] as const
            }
          >
            {(item) => (
              <button
                type="button"
                ref={(element) => {
                  if (item.id === "connected") connectedViewButton = element
                }}
                aria-pressed={
                  !suggested() && directoryView() === item.id ? "true" : "false"
                }
                onClick={() =>
                  setDirectoryView(
                    directoryView() === item.id ? "browse" : item.id
                  )
                }
                class={cn(
                  "connector-status-pill min-h-11 min-w-0 rounded-full px-3 py-2 text-sm! font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  !suggested() && directoryView() === item.id
                    ? "bg-foreground text-background!"
                    : "bg-muted text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            )}
          </For>
          <button
            type="button"
            aria-pressed={suggested() ? "true" : "false"}
            onClick={() => {
              const next = !suggested()
              setDirectoryView("browse")
              setSuggested(next)
            }}
            class={cn(
              "connector-status-pill min-h-11 min-w-0 rounded-full px-3 py-2 text-sm! font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              suggested()
                ? "bg-foreground text-background!"
                : "bg-muted text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            )}
          >
            <T>Suggested</T>
          </button>
          <Show when={attentionCount() > 0}>
            <button
              ref={(element) => {
                attentionViewButton = element
              }}
              type="button"
              aria-pressed={directoryView() === "attention" ? "true" : "false"}
              onClick={() =>
                setDirectoryView(
                  directoryView() === "attention" ? "browse" : "attention"
                )
              }
              class={cn(
                "connector-status-pill min-h-11 min-w-0 rounded-full px-3 py-2 text-sm! font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                directoryView() === "attention"
                  ? "bg-foreground text-background!"
                  : "bg-muted text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              )}
            >
              <T>
                Needs attention (<Var>{attentionCount()}</Var>)
              </T>
            </button>
          </Show>
        </div>
      </Show>

      <Show when={reviewApp()}>
        {(app) => {
          const attempt = () => {
            const uid = authUser()?.uid
            return uid ? pendingComposioAppConnect(uid, app().slug) : undefined
          }
          const notFinishedAttempt = () =>
            attempt()?.notFinished ? attempt() : undefined
          return (
            <section
              ref={connectionReview}
              class="connection-capability-preview"
              tabindex="-1"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation()
                  closeReview(true)
                }
              }}
              aria-label={t(msg("Review {{name}} connection"), {
                name: app().name,
              })}
            >
              <div class="connection-preview-heading">
                <AppIcon
                  url={app().iconUrl}
                  alt=""
                  class="h-10 w-10 shrink-0"
                />
                <div class="connection-preview-copy">
                  <h2>{app().name}</h2>
                  <p>
                    <T>What this connection adds</T>
                  </p>
                </div>
                <Button
                  variant="ghost"
                  class="min-h-11 min-w-11"
                  onClick={(event) => closeReview(event.detail === 0)}
                  aria-label={t(msg("Close connection details"))}
                >
                  ×
                </Button>
              </div>
              <p class="connection-preview-description">{app().description}</p>
              <div class="connection-preview-facts">
                <span>
                  <T>
                    <Var>{app().toolCount}</Var> tools
                  </T>
                </span>
                <Show when={app().triggerCount > 0}>
                  <span>
                    <T>
                      <Var>{app().triggerCount}</Var> triggers
                    </T>
                  </span>
                </Show>
                <For each={app().categories}>
                  {(name) => <span>{name}</span>}
                </For>
              </div>
              <Show when={app().installUrl}>
                {(installUrl) => (
                  <AppInstallStep
                    class="mt-4"
                    name={app().name}
                    installUrl={installUrl()}
                  />
                )}
              </Show>
              <p class="connection-preview-access">
                <T>
                  Choose an account and review the requested access in the
                  connection window.
                </T>
              </p>
              <Show when={attempt()?.checking}>
                <p
                  class="text-xs leading-5 text-muted-foreground"
                  role="status"
                >
                  <T>Checking sign-in…</T>
                </p>
              </Show>
              <Show when={notFinishedAttempt()}>
                <p
                  class="text-xs leading-5 text-muted-foreground"
                  role="status"
                >
                  <T>
                    Sign-in window closed before finishing. Continue again to
                    retry, or cancel this attempt.
                  </T>
                </p>
              </Show>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => handleConnect(app())}
                  disabled={
                    connect.isPending && connect.variables?.slug === app().slug
                  }
                >
                  <Show
                    when={
                      !(
                        connect.isPending &&
                        connect.variables?.slug === app().slug
                      )
                    }
                    fallback={<T>Opening…</T>}
                  >
                    <T>
                      Continue to <Var>{app().name}</Var>
                    </T>
                    <ExternalLink class="h-4 w-4" />
                  </Show>
                </Button>
                <Show when={notFinishedAttempt()}>
                  {(attempt) => (
                    <Button
                      type="button"
                      variant="ghost"
                      class="min-h-11"
                      disabled={
                        disconnect.isPending &&
                        disconnect.variables?.connectionId === attempt().id
                      }
                      onClick={() =>
                        handleDisconnect(app(), {
                          id: attempt().id,
                          status: "INITIATED",
                          alias: "",
                        })
                      }
                    >
                      <T>Cancel sign-in</T>
                    </Button>
                  )}
                </Show>
              </div>
            </section>
          )
        }}
      </Show>
      <Show when={suggested()}>
        <p class="text-sm text-muted-foreground" role="status">
          {recommendations.isPending ? (
            <T>Finding apps for you…</T>
          ) : recommendations.isError ? (
            <T>Suggestions couldn't load. Try All apps.</T>
          ) : recommendationData()?.basis === "personalized" ? (
            <T>Based on your memories and work with Ditto.</T>
          ) : (
            <T>
              Popular apps to try. Connect apps you use to give Ditto more
              context.
            </T>
          )}
        </p>
        <Show
          when={
            !recommendations.isPending &&
            !recommendations.isError &&
            directoryEntries().length === 0
          }
        >
          <p class="text-sm text-muted-foreground">
            <T>No suggestions match these filters. Try All apps.</T>
          </p>
        </Show>
      </Show>
      <div class="text-xs text-muted-foreground">
        <p aria-live="polite" aria-atomic="true">
          <Show
            when={
              !suggested() ||
              (!recommendations.isPending && !recommendations.isError)
            }
          >
            <Show
              when={!catalogPending() && !issueStatusPending()}
              fallback={<T>Loading app catalog…</T>}
            >
              <Show
                when={visibleCount() === 1}
                fallback={
                  <T>
                    <Var>{visibleCount()}</Var> apps
                  </T>
                }
              >
                <T>1 app</T>
              </Show>
            </Show>
          </Show>
        </p>
        <Show when={showNoExactMatch()}>
          <p>
            <T>
              No app is named “<Var>{query()}</Var>”. These names are close.
            </T>
          </p>
        </Show>
      </div>

      <Show
        when={
          catalog.isError &&
          (retainedCatalog() !== undefined || nativeApps().length > 0)
        }
      >
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
          role="alert"
        >
          <p class="text-sm text-muted-foreground">
            <T>Additional connections couldn't be refreshed.</T>
          </p>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            onClick={retryDirectory}
          >
            <T>Retry catalog</T>
          </Button>
        </div>
      </Show>

      <Show when={issueStatusError()}>
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
          role="alert"
        >
          <p class="text-sm text-muted-foreground">
            <T>Connection issues couldn't be refreshed.</T>
          </p>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            onClick={retryDirectory}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>

      <Show
        when={
          suggested()
            ? directoryEntries().length > 0
            : !initialDirectoryCatalogLoading() &&
              (!catalogPending() || directoryEntries().length > 0)
        }
        fallback={!suggested() && <CatalogSkeleton view={view()} />}
      >
        <Show
          when={!catalogError() || directoryEntries().length > 0}
          fallback={
            <div
              class="rounded-lg border border-destructive/30 bg-destructive/5 p-4"
              role="alert"
            >
              <p class="text-sm font-medium text-foreground">
                <Show
                  when={query()}
                  fallback={<T>We couldn't load the app catalog.</T>}
                >
                  <T>That search didn't go through. Try different words.</T>
                </Show>
              </p>
              <Button
                variant="outline"
                size="sm"
                class="mt-3 min-h-11"
                onClick={retryDirectory}
              >
                <T>Try again</T>
              </Button>
            </div>
          }
        >
          <Show
            when={
              directoryEntries().length > 0 ||
              catalogPending() ||
              searchDebouncing() ||
              props.nativePending ||
              issueStatusPending()
            }
            fallback={
              <div class="rounded-lg border border-border py-10 text-center">
                <p class="text-sm font-medium text-foreground">
                  <Show
                    when={props.connectionDirectory && !query() && !category()}
                    fallback={<T>No apps match these filters.</T>}
                  >
                    {props.nativeError || issueStatusError() ? (
                      <T>Some connection statuses are unavailable</T>
                    ) : directoryView() === "connected" ? (
                      <T>No connections yet</T>
                    ) : directoryView() === "attention" ? (
                      <T>No connections need attention</T>
                    ) : (
                      <T>No connections available</T>
                    )}
                  </Show>
                </p>
                <p class="mt-1 text-xs text-muted-foreground">
                  <Show
                    when={
                      props.connectionDirectory &&
                      directoryView() === "connected" &&
                      !query() &&
                      !category()
                    }
                    fallback={
                      props.connectionDirectory &&
                      directoryView() === "attention" &&
                      !query() &&
                      !category() &&
                      !props.nativeError ? (
                        <T>Your loaded connections have no reported issues.</T>
                      ) : (
                        <T>Try a different search, status, or category.</T>
                      )
                    }
                  >
                    <T>Browse connections to add the services you use.</T>
                  </Show>
                </p>
                <Show
                  when={
                    props.connectionDirectory && directoryView() !== "browse"
                  }
                >
                  <Button
                    class="mt-4 min-h-11"
                    variant="outline"
                    onClick={(event) => {
                      setDirectoryView("browse")
                      if (event.detail === 0) directorySearch()?.focus()
                    }}
                  >
                    <T>Search all apps</T>
                  </Button>
                </Show>
              </div>
            }
          >
            <div
              class={cn(
                "studio-catalog-results",
                view() === "list"
                  ? "overflow-hidden rounded-lg border border-border divide-y divide-border"
                  : "grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
              )}
            >
              <Show
                when={
                  props.nativePending ||
                  ownedAppsQuery.isPending ||
                  issueStatusPending() ||
                  catalogPending()
                }
              >
                <div
                  class="p-4"
                  role="status"
                  aria-label={t(msg("Loading connections"))}
                >
                  <Skeleton class="h-14 w-full" />
                </div>
              </Show>
              <For each={directoryEntries()}>
                {(entry) =>
                  entry.kind === "native"
                    ? ((app: NativeCatalogApp) => (
                        <Show
                          when={props.connectionDirectory}
                          fallback={
                            <NativeCatalogAppRow app={app} view={view()} />
                          }
                        >
                          <SettingsAppRow
                            statusInSummary
                            icon={
                              <NativeAppIcon app={app}>
                                <ConnectorLogo
                                  avatar
                                  logoKey={app.logoKey}
                                  logoUrl={app.logoUrl}
                                  provider={app.slug}
                                  size={22}
                                />
                              </NativeAppIcon>
                            }
                            name={app.name}
                            summary={
                              app.builtIn ? (
                                <>
                                  <span class="block">{app.description}</span>
                                  <span class="block">
                                    <T>No sign-in required</T>
                                  </span>
                                </>
                              ) : (
                                app.description
                              )
                            }
                            availableLabel={
                              app.builtIn ? <T>Available</T> : undefined
                            }
                            action={
                              !app.connected && app.onConnect ? (
                                <Button
                                  variant="outline"
                                  class="relative z-10 min-h-11"
                                  disabled={app.connecting}
                                  onClick={app.onConnect}
                                  aria-label={nativeConnectActionLabel(t, app)}
                                >
                                  {app.connecting ? (
                                    <T>Connecting</T>
                                  ) : app.checkConnection ? (
                                    <T>Check connection</T>
                                  ) : (
                                    <T>Connect</T>
                                  )}
                                </Button>
                              ) : (
                                <span
                                  class="connection-action-label"
                                  aria-hidden="true"
                                >
                                  {app.manageOnly
                                    ? t(msg("Manage"))
                                    : app.status === "attention"
                                      ? app.groupsServices
                                        ? t(msg("Review connection"))
                                        : t(msg("Reconnect"))
                                      : app.connected
                                        ? t(msg("Manage"))
                                        : t(msg("Set up"))}
                                </span>
                              )
                            }
                            status={
                              app.status ??
                              (app.connected ? "connected" : "available")
                            }
                            ariaLabel={
                              app.manageOnly
                                ? t(msg("Manage {{name}}"), { name: app.name })
                                : app.status === "attention"
                                  ? app.groupsServices
                                    ? t(msg("Review {{name}} connection"), {
                                        name: app.name,
                                      })
                                    : t(msg("Reconnect {{name}}"), {
                                        name: app.name,
                                      })
                                  : undefined
                            }
                            onOpen={app.onManage}
                            footer={
                              app.skills ? (
                                <AppSkillsOffer skills={app.skills} />
                              ) : undefined
                            }
                          />
                        </Show>
                      ))(entry.app)
                    : ((app: ComposioApp) => (
                        <CatalogApp
                          app={app}
                          view={view()}
                          directory={props.connectionDirectory}
                          connecting={
                            connect.isPending &&
                            connect.variables?.slug === app.slug
                          }
                          disconnecting={
                            disconnect.isPending &&
                            disconnect.variables?.slug === app.slug
                          }
                          onConnect={() =>
                            props.connectionDirectory
                              ? reviewConnection(app)
                              : handleConnect(app)
                          }
                          onManage={() => setManagedAppSlug(app.slug)}
                        />
                      ))(entry.app)
                }
              </For>
            </div>
          </Show>
        </Show>
      </Show>

      {/*
        Prefetch 1400px ahead of the sentinel so the next 50-row (~3600px)
        Composio page starts loading before the user scrolls past the last
        Composio row into trailing native entries, while remaining well below
        one page height so pages never cascade.
      */}
      <InfiniteListSentinel
        hasMore={hasNextPage}
        isFetching={fetchingNextPage}
        isError={nextPageError}
        fetchNext={loadMore}
        label="apps"
        loadLabel={t(msg("Load more"))}
        loadAriaLabel={t(msg("Load more apps"))}
        loadingLabel={t(msg("Loading apps…"))}
        retryAriaLabel={t(msg("Retry loading apps"))}
        maxAutoPages={30}
        maxAutoPagesPerScroll={2}
        rootMargin="1400px 0px"
        resetKey={() => `${directoryView()}:${requestKey()}`}
        hideButtonWhileAuto
      />

      <Show when={managedApp()} keyed>
        {(app) => (
          <AccountManagerDialog
            app={app}
            open={matchesComposioConnectSlug(app.slug, managedAppSlug() ?? "")}
            connecting={
              connect.isPending && connect.variables?.slug === app.slug
            }
            disconnectingId={
              disconnect.isPending && disconnect.variables?.slug === app.slug
                ? disconnect.variables?.connectionId
                : undefined
            }
            updatingId={
              updateAlias.isPending && updateAlias.variables?.slug === app.slug
                ? updateAlias.variables?.connectionId
                : undefined
            }
            settingDefaultId={
              setDefault.isPending && setDefault.variables?.slug === app.slug
                ? setDefault.variables?.connectionId
                : undefined
            }
            onMakeDefault={(connection) => {
              setManagerFailure(undefined)
              void setDefault
                .mutate({ slug: app.slug, connectionId: connection.id })
                .then(
                  () =>
                    toast.success(
                      t(msg("Default {{name}} account updated."), {
                        name: app.name,
                      })
                    ),
                  () =>
                    tellFailure(
                      app,
                      connection,
                      t(msg("Couldn't change the default account."))
                    )
                )
            }}
            onOpenChange={(open) => {
              if (!open) {
                checkConnection.reset()
                setManagedAppSlug(undefined)
              }
            }}
            onAddAccount={() => handleConnect(app)}
            onResumePending={(connection) =>
              handleResumePending(app, connection)
            }
            onReconnect={(connection) => handleConnect(app, "", connection)}
            checkingId={
              checkConnection.isPending &&
              checkConnection.variables?.slug === app.slug
                ? checkConnection.variables.connectionId
                : undefined
            }
            checkResult={
              checkConnection.isSuccess &&
              checkConnection.data &&
              checkConnection.variables?.slug === app.slug
                ? {
                    connectionId: checkConnection.variables.connectionId,
                    status: checkConnection.data.status,
                  }
                : undefined
            }
            failure={
              managerFailure()?.slug === app.slug ? managerFailure() : undefined
            }
            onCheck={(connection) => handleCheckConnection(app, connection)}
            onDisconnect={(connection) => handleDisconnect(app, connection)}
            onUpdateAlias={(connection, alias) => {
              setManagerFailure(undefined)
              void updateAlias
                .mutate({ slug: app.slug, connectionId: connection.id, alias })
                .then(
                  () =>
                    toast.success(
                      alias
                        ? t(msg("Account label saved for {{name}}."), {
                            name: app.name,
                          })
                        : t(msg("Account label removed for {{name}}."), {
                            name: app.name,
                          })
                    ),
                  () =>
                    tellFailure(
                      app,
                      connection,
                      t(msg("Couldn't save that account label."))
                    )
                )
            }}
          />
        )}
      </Show>
      <NativeAppConnectionDialog
        app={ownedAppsData()?.apps.find((app) => app.id === ownedAppId())}
        open={!!ownedAppId()}
        onOpenChange={(open) => !open && setOwnedAppId("")}
        onRetry={() => void ownedAppsQuery.refetch()}
        onManageChat={props.onManageChatApp}
      />
    </section>
  )
}

/**
 * The accessible name of a native app's connect action. Every row's visible
 * text is the same ("Connect"), so the name carries the app (DITTO-3991).
 */
const nativeConnectActionLabel = (
  t: ReturnType<typeof useT>,
  app: Pick<NativeCatalogApp, "name" | "connecting" | "checkConnection">
) =>
  app.connecting
    ? t(msg("Connecting {{name}}"), { name: app.name })
    : app.checkConnection
      ? t(msg("Check {{name}} connection"), { name: app.name })
      : t(msg("Connect {{name}}"), { name: app.name })

/** The app's own icon, or the logo passed as children when it has none. */
const NativeAppIcon: Component<{
  app: NativeCatalogApp
  children: JSX.Element
}> = (props) => (
  <Show
    when={props.app.iconUrl !== undefined}
    fallback={
      <Show when={props.app.icon} keyed fallback={props.children}>
        {(Icon) => <Icon />}
      </Show>
    }
  >
    <AppIcon url={props.app.iconUrl} alt="" />
  </Show>
)

const NativeCatalogAppRow: Component<{
  app: NativeCatalogApp
  view: CatalogView
}> = (props) => {
  const t = useT()
  const status = (): ComposioAppConnectionStatus =>
    props.app.status === "attention"
      ? "needs_attention"
      : props.app.status === "pending"
        ? "connecting"
        : props.app.connected
          ? "connected"
          : "available"

  return (
    <article
      class={cn(
        "group min-w-0 bg-background transition-colors hover:bg-muted/30",
        props.view === "list"
          ? "flex flex-col gap-3 p-3 sm:flex-row sm:items-center"
          : "flex min-h-44 flex-col rounded-xl p-3 outline-none ring-1 ring-transparent transition-[background-color,box-shadow] duration-150 hover:bg-muted/45 focus-within:bg-muted/45 focus-within:ring-ring/60"
      )}
    >
      <div
        class={cn(
          "flex min-w-0 gap-3",
          props.view === "list"
            ? "flex-1 items-center"
            : "flex-col items-start gap-2"
        )}
      >
        <div
          class={cn(
            "flex shrink-0 items-center justify-center rounded-lg bg-muted text-foreground",
            props.view === "list" ? "h-10 w-10" : "h-12 w-12 rounded-xl"
          )}
        >
          <NativeAppIcon app={props.app}>
            <Show
              when={props.app.slug !== "github"}
              fallback={<Github class="h-5 w-5" aria-hidden="true" />}
            >
              <ConnectorLogo
                logoKey={props.app.logoKey}
                logoUrl={props.app.logoUrl}
                provider={props.app.slug}
                size={22}
                aria-label={`${props.app.name} logo`}
              />
            </Show>
          </NativeAppIcon>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h3 class="truncate text-sm font-semibold text-foreground">
              {props.app.name}
            </h3>
            <Show
              when={props.app.status === "coming-soon"}
              fallback={
                <AppStatus status={status()} compact={props.view === "cards"} />
              }
            >
              <SettingsAppStatusPill
                status="coming-soon"
                compact={props.view === "cards"}
              />
            </Show>
          </div>
          <p
            class={cn(
              "mt-0.5 text-xs text-muted-foreground",
              props.view === "list"
                ? "line-clamp-1 leading-5"
                : "line-clamp-2 leading-4"
            )}
          >
            {props.app.description}
          </p>
          <Show when={props.app.skills}>
            {(skills) => <AppSkillsOffer skills={skills()} />}
          </Show>
        </div>
      </div>
      <Show when={props.app.onConnect || props.app.onManage}>
        <div
          class={cn(
            "flex items-center justify-end",
            props.view === "cards" && "mt-auto pt-2"
          )}
        >
          <Button
            variant={props.view === "cards" ? "secondary" : "ghost"}
            size="sm"
            class={cn(
              "text-foreground",
              props.view === "list"
                ? "min-h-11 min-w-24"
                : "h-8 min-w-20 rounded-full px-3 text-xs shadow-none"
            )}
            onClick={
              !props.app.connected && props.app.onConnect
                ? props.app.onConnect
                : props.app.onManage
            }
            disabled={props.app.connecting}
            aria-label={
              props.app.connecting ||
              (!props.app.connected && props.app.onConnect)
                ? nativeConnectActionLabel(t, props.app)
                : t(msg("Manage {{name}}"), { name: props.app.name })
            }
          >
            {props.app.connecting ? (
              <T>Connecting</T>
            ) : !props.app.connected && props.app.onConnect ? (
              props.app.checkConnection ? (
                <T>Check connection</T>
              ) : (
                <T>Connect</T>
              )
            ) : (
              <T>Manage</T>
            )}
          </Button>
        </div>
      </Show>
    </article>
  )
}

/**
 * An official app's bundled skills (DITTO-1580): an offer beside the app,
 * never part of connecting it. `relative z-10` keeps the button above a
 * directory row's full-row target.
 */
function AppSkillsOffer(props: {
  skills: NonNullable<NativeCatalogApp["skills"]>
}) {
  const t = useT()
  return (
    <span class="connection-skills-offer relative z-10 mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <Show
        when={!props.skills.installed}
        fallback={
          <span>
            {t(msg("{{vendor}} skills added"), {
              vendor: props.skills.vendor,
            })}
          </span>
        }
      >
        <span>
          {t(msg("Includes skills from {{vendor}}"), {
            vendor: props.skills.vendor,
          })}
        </span>
        <Button
          type="button"
          variant="link"
          size="sm"
          class="h-auto min-h-11 px-0 text-xs md:min-h-6"
          aria-label={t(msg("Add {{vendor}} skills"), {
            vendor: props.skills.vendor,
          })}
          onClick={(event: MouseEvent) => {
            event.stopPropagation()
            props.skills.onAdd()
          }}
        >
          <T>Add skills</T>
        </Button>
      </Show>
    </span>
  )
}

const CatalogApp: Component<{
  app: ComposioApp
  view: CatalogView
  directory?: boolean
  connecting: boolean
  disconnecting: boolean
  onConnect: () => void
  onManage: () => void
}> = (props) => {
  const t = useT()
  const { user: catalogAuthUser } = useAuth()
  const connected = () => props.app.connectionStatus === "connected"
  // With an install link the steps are in the connection's own panel, so the
  // row keeps saying what the app does.
  const setupInstructions = () =>
    connected() || props.app.installUrl
      ? undefined
      : props.app.setupInstructions
  const abandonedReconnect = () =>
    hasAbandonedReconnect(catalogAuthUser()?.uid, props.app)
  const needsAttention = () =>
    props.app.connectionStatus === "needs_attention" || abandonedReconnect()
  const effectiveConnectionStatus = (): ComposioAppConnectionStatus =>
    needsAttention() ? "needs_attention" : props.app.connectionStatus
  const establishedConnections = () =>
    props.app.connections.filter(
      (connection) => !isPendingConnection(connection)
    )
  const onlyPendingConnections = () =>
    props.app.connections.length > 0 && establishedConnections().length === 0
  const pendingAttempt = () => {
    const uid = catalogAuthUser()?.uid
    return uid ? pendingComposioAppConnect(uid, props.app.slug) : undefined
  }
  const signInNotFinished = () =>
    !needsAttention() &&
    onlyPendingConnections() &&
    (pendingAttempt()?.notFinished === true ||
      (props.app.connectionStatus === "connecting" &&
        !pendingAttempt()?.authorizing &&
        !pendingAttempt()?.checking))
  const issueReason = () => appConnectionIssue(props.app, t)
  /** Named accounts by name; the ones nothing identifies as one count. */
  const accountSummary = () => {
    const names = establishedConnections().map((connection) =>
      connectionAccountName(connection, "")
    )
    const named = names.filter(Boolean)
    const unnamed = names.length - named.length
    if (unnamed === 0) return named.join(" · ")
    if (named.length > 0)
      return [...named, t(msg("{{count}} more"), { count: unnamed })].join(
        " · "
      )
    return unnamed === 1
      ? t(msg("Connected account"))
      : t(msg("{{count}} accounts"), { count: unnamed })
  }
  const busy = () => props.connecting || props.disconnecting
  const actionLabel = () => {
    if (props.disconnecting) return "Updating…"
    if (props.connecting || effectiveConnectionStatus() === "connecting")
      return "Connecting…"
    if (props.app.connections.length > 0) return "Manage"
    return "Connect"
  }

  const canConnect = () => !props.app.noAuth || connected()
  const open = () =>
    props.app.connections.length > 0 ? props.onManage() : props.onConnect()

  return (
    <Show
      when={props.directory}
      fallback={
        <article
          class={cn(
            "group min-w-0 bg-background transition-colors hover:bg-muted/30",
            props.view === "list"
              ? "flex flex-col gap-3 p-3 sm:flex-row sm:items-center"
              : "flex min-h-44 flex-col rounded-xl p-3 outline-none ring-1 ring-transparent transition-[background-color,box-shadow] duration-150 hover:bg-muted/45 focus-within:bg-muted/45 focus-within:ring-ring/60"
          )}
        >
          <div
            class={cn(
              "flex min-w-0 gap-3",
              props.view === "list"
                ? "flex-1 items-center"
                : "flex-col items-start gap-2"
            )}
          >
            <AppIcon
              url={props.app.iconUrl}
              alt=""
              class={
                props.view === "list" ? "h-10 w-10" : "h-12 w-12 rounded-xl"
              }
            />
            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <h3 class="truncate text-sm font-semibold text-foreground">
                  {props.app.name}
                </h3>
                <AppStatus
                  status={effectiveConnectionStatus()}
                  compact={props.view === "cards"}
                />
              </div>
              <p
                class={cn(
                  "mt-0.5 text-xs text-muted-foreground",
                  setupInstructions()
                    ? "leading-5"
                    : props.view === "list"
                      ? "line-clamp-1 leading-5"
                      : "line-clamp-2 leading-4"
                )}
              >
                {setupInstructions() || props.app.description}
              </p>
            </div>
          </div>
          <div
            class={cn(
              "flex items-center gap-3",
              props.view === "list"
                ? "justify-between sm:justify-end"
                : "mt-auto justify-between pt-2"
            )}
          >
            <span class="whitespace-nowrap text-[11px] text-muted-foreground">
              <T>
                <Var>{props.app.toolCount}</Var> tools
              </T>
            </span>
            <Show when={!props.app.noAuth || connected()}>
              <Button
                variant={
                  props.view === "cards"
                    ? "secondary"
                    : props.app.connections.length > 0
                      ? "ghost"
                      : "outline"
                }
                size="sm"
                class={cn(
                  "min-w-24",
                  props.view === "list"
                    ? "min-h-11"
                    : "h-8 rounded-full px-3 text-xs shadow-none",
                  props.app.connections.length > 0 && "text-foreground"
                )}
                // A pending sign-in must not lock the app: an abandoned Google
                // consent screen stays "connecting" until the provider expires
                // it, and the account manager is where it can be removed or
                // retried (backend#4606).
                disabled={busy()}
                onClick={() =>
                  props.app.connections.length > 0
                    ? props.onManage()
                    : props.onConnect()
                }
              >
                <Show
                  when={busy()}
                  fallback={
                    props.app.connections.length > 0 ? (
                      <Users class="h-4 w-4" />
                    ) : (
                      <ExternalLink class="h-4 w-4" />
                    )
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                {actionLabel()}
              </Button>
            </Show>
          </div>
        </article>
      }
    >
      <SettingsAppRow
        statusInSummary
        icon={
          <AppIcon url={props.app.iconUrl} alt="" class="connection-logo" />
        }
        name={props.app.name}
        summary={
          <>
            <Show when={establishedConnections().length > 0}>
              <span class="connection-account-summary block">
                {accountSummary()}
              </span>
            </Show>
            <Show when={onlyPendingConnections() && !needsAttention()}>
              <span class="connection-account-summary block">
                {signInNotFinished() ? (
                  <T>Sign-in wasn't finished</T>
                ) : pendingAttempt()?.checking ? (
                  <T>Checking sign-in…</T>
                ) : (
                  <T>Waiting for sign-in…</T>
                )}
              </span>
            </Show>
            <Show when={!needsAttention()}>
              {props.app.recommendationReason === "mentioned" ? (
                <T>You mentioned this app in your memories.</T>
              ) : props.app.recommendationReason === "workflow" ? (
                <T>Fits the work you do with Ditto.</T>
              ) : (
                setupInstructions() || props.app.description
              )}
            </Show>
            <span class="block">
              <T>
                <Var>{props.app.toolCount}</Var> tools
              </T>
              <Show when={!canConnect()}>
                {" · "}
                <T>No sign-in required</T>
              </Show>
            </span>
          </>
        }
        action={
          <Show when={canConnect()}>
            <span class="connection-action-label" aria-hidden="true">
              {needsAttention()
                ? t(msg("Review connection"))
                : onlyPendingConnections()
                  ? signInNotFinished()
                    ? t(msg("Resume or cancel"))
                    : t(msg("Manage"))
                  : props.app.connections.length > 0
                    ? t(msg("Manage"))
                    : t(msg("Connect"))}
            </span>
          </Show>
        }
        status={
          signInNotFinished()
            ? "available"
            : settingsAppStatus(effectiveConnectionStatus())
        }
        availableLabel={!canConnect() ? <T>Available</T> : undefined}
        // First and in place of "Needs attention": a row shows one line, and
        // anything after the account names is cut off.
        attentionReason={needsAttention() ? issueReason() : undefined}
        ariaLabel={
          needsAttention()
            ? t(msg("Review {{name}} connection"), { name: props.app.name })
            : props.app.connections.length > 0
              ? t(msg("Open {{name}}"), { name: props.app.name })
              : t(msg("Connect {{name}}"), { name: props.app.name })
        }
        ariaHaspopup={props.app.connections.length > 0 ? "dialog" : false}
        disabled={busy()}
        onOpen={canConnect() ? open : undefined}
      />
    </Show>
  )
}

const ManagerFailureNotice: Component<{ failure: ManagerFailure }> = (
  props
) => (
  <div
    role="alert"
    class="flex min-w-0 flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
  >
    <div class="min-w-0 [overflow-wrap:anywhere]">
      <p class="font-medium text-foreground">{props.failure.title}</p>
      <Show when={props.failure.message}>
        <p class="mt-0.5 text-muted-foreground">{props.failure.message}</p>
      </Show>
    </div>
    <Show when={props.failure.sendFeedback}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="min-h-11"
        onClick={() => props.failure.sendFeedback?.()}
      >
        <T>Send feedback</T>
      </Button>
    </Show>
  </div>
)

const AccountManagerDialog: Component<{
  app: ComposioApp
  open: boolean
  connecting: boolean
  disconnectingId?: string
  updatingId?: string
  settingDefaultId?: string
  onOpenChange: (open: boolean) => void
  onAddAccount: () => void
  onResumePending: (connection: ComposioConnection) => void
  onReconnect: (connection: ComposioConnection) => void
  checkingId?: string
  checkResult?: { connectionId: string; status: "valid" | "reconnect_required" }
  failure?: ManagerFailure
  onCheck: (connection: ComposioConnection) => void
  onDisconnect: (connection: ComposioConnection) => void
  onUpdateAlias: (connection: ComposioConnection, alias: string) => void
  onMakeDefault: (connection: ComposioConnection) => void
}> = (props) => {
  const t = useT()
  const { user: managerAuthUser } = useAuth()
  const reconnectAttempt = () => {
    const uid = managerAuthUser()?.uid
    return uid ? pendingComposioAppReconnect(uid, props.app.slug) : undefined
  }
  const connectAttempt = () => {
    const uid = managerAuthUser()?.uid
    return uid ? pendingComposioAppConnect(uid, props.app.slug) : undefined
  }
  const activeConnections = () =>
    props.app.connections.filter((connection) => connection.status === "ACTIVE")
  // A default only matters once there is a choice to make.
  const choosesDefault = () =>
    activeConnections().length > 1 ||
    props.app.connections.some(
      (connection) => connection.isDefault && connection.needsReconnect
    )
  const atAccountLimit = () =>
    activeConnections().length >= props.app.maxConnections

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[min(48rem,calc(100dvh-2rem))] min-w-0 overflow-y-auto p-4 sm:p-6 sm:max-w-2xl">
        <DialogHeader>
          <div class="flex min-w-0 items-start gap-3 text-left">
            <AppIcon
              url={props.app.iconUrl}
              alt=""
              class="h-11 w-11 shrink-0"
            />
            <div class="min-w-0 flex-1">
              <DialogTitle class="break-words leading-snug [overflow-wrap:anywhere]">
                <T>
                  Manage <Var>{props.app.name}</Var> accounts
                </T>
              </DialogTitle>
              <DialogDescription class="mt-1 break-words text-pretty">
                <T>
                  Connected accounts are identified automatically. Add another
                  whenever you need one; labels are optional.
                </T>
                <Show when={choosesDefault()}>
                  {" "}
                  <T>
                    Ditto uses the default account unless you ask for a specific
                    one.
                  </T>
                </Show>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <AccountReach />
        <div class="min-w-0 divide-y divide-border rounded-lg border border-border">
          <For each={props.app.connections}>
            {(connection, index) => {
              const isPendingReconnect = () =>
                isPendingConnection(connection) &&
                isSavedComposioConnection(managerAuthUser()?.uid, connection)
              const isAbandonedReconnect = () => {
                const attempt = reconnectAttempt()
                return (
                  isPendingReconnect() &&
                  !(attempt?.id === connection.id && attempt.verifying)
                )
              }
              const isPendingInitial = () =>
                isPendingConnection(connection) && !isPendingReconnect()
              const isAbandonedInitial = () =>
                isPendingInitial() &&
                (connectAttempt()?.notFinished === true ||
                  (!connectAttempt()?.authorizing &&
                    !connectAttempt()?.checking))
              return (
                <ConnectionAccountRow
                  appName={props.app.name}
                  canCheck={props.app.slug === "confluence"}
                  checking={props.checkingId === connection.id}
                  checkStatus={
                    props.checkResult?.connectionId === connection.id
                      ? props.checkResult.status
                      : undefined
                  }
                  failure={
                    props.failure?.connectionId === connection.id
                      ? props.failure
                      : undefined
                  }
                  onCheck={() => props.onCheck(connection)}
                  onReconnect={() => props.onReconnect(connection)}
                  onResumePending={() => props.onResumePending(connection)}
                  reconnecting={props.connecting}
                  connection={connection}
                  isPendingInitial={isPendingInitial()}
                  isAbandonedInitial={isAbandonedInitial()}
                  isAbandonedReconnect={isAbandonedReconnect()}
                  fallbackLabel={
                    index() === 0
                      ? t(msg("{{app}} account"), { app: props.app.name })
                      : t(msg("{{app}} account {{number}}"), {
                          app: props.app.name,
                          number: index() + 1,
                        })
                  }
                  updating={props.updatingId === connection.id}
                  disconnecting={props.disconnectingId === connection.id}
                  isDefault={
                    choosesDefault() &&
                    connection.status === "ACTIVE" &&
                    connection.isDefault === true
                  }
                  canMakeDefault={
                    choosesDefault() &&
                    connection.status === "ACTIVE" &&
                    !connection.needsReconnect &&
                    connection.isDefault !== true
                  }
                  settingDefault={props.settingDefaultId === connection.id}
                  defaultBusy={
                    // One default change at a time per app: overlapping
                    // requests could land out of order.
                    props.settingDefaultId !== undefined
                  }
                  onSave={(alias) => props.onUpdateAlias(connection, alias)}
                  onDisconnect={() => props.onDisconnect(connection)}
                  onMakeDefault={() => props.onMakeDefault(connection)}
                />
              )
            }}
          </For>
        </div>

        <Show when={props.app.installUrl}>
          {(installUrl) => (
            <AppInstallStep name={props.app.name} installUrl={installUrl()} />
          )}
        </Show>

        <div class="flex min-w-0 flex-col gap-3 rounded-lg bg-muted/45 p-3 sm:p-4">
          <div>
            <h3 class="text-sm font-semibold text-foreground">
              <T>Add another account</T>
            </h3>
            <p class="mt-0.5 text-xs leading-5 text-muted-foreground">
              <T>Sign in first. You can add an optional label afterward.</T>
            </p>
          </div>
          <Button
            type="button"
            class="h-auto min-h-11 max-w-full whitespace-normal break-words py-2 sm:self-start"
            disabled={atAccountLimit() || props.connecting}
            onClick={props.onAddAccount}
          >
            <Show
              when={!props.connecting}
              fallback={<Loader2 class="h-4 w-4 animate-spin" />}
            >
              <Plus class="h-4 w-4" />
            </Show>
            <Show
              fallback={<T>Connect another account</T>}
              when={props.connecting}
            >
              <T>Opening…</T>
            </Show>
          </Button>
          <Show when={props.failure && !props.failure.connectionId}>
            <ManagerFailureNotice failure={props.failure!} />
          </Show>
          <Show when={atAccountLimit()}>
            <p class="text-xs text-muted-foreground">
              <T>
                This provider supports up to{" "}
                <Var>{props.app.maxConnections}</Var> connected accounts per
                app.
              </T>
            </p>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const ConnectionAccountRow: Component<{
  appName: string
  canCheck: boolean
  checking: boolean
  checkStatus?: "valid" | "reconnect_required"
  failure?: ManagerFailure
  onCheck: () => void
  onReconnect: () => void
  onResumePending: () => void
  reconnecting: boolean
  connection: ComposioConnection
  isPendingInitial: boolean
  isAbandonedInitial: boolean
  isAbandonedReconnect: boolean
  fallbackLabel: string
  updating: boolean
  disconnecting: boolean
  isDefault: boolean
  canMakeDefault: boolean
  settingDefault: boolean
  defaultBusy: boolean
  onSave: (alias: string) => void
  onDisconnect: () => void
  onMakeDefault: () => void
}> = (props) => {
  const t = useT()
  const [alias, setAlias] = createSignal(props.connection.label ?? "")
  const [editing, setEditing] = createSignal(false)
  let labelInput: HTMLInputElement | undefined
  let editButton: HTMLButtonElement | undefined
  const changeEditing = (next: boolean, event: MouseEvent) => {
    setEditing(next)
    // The previous control unmounts. Follow keyboard users into and out of
    // the field without raising the software keyboard on a tap.
    if (event.detail === 0)
      queueMicrotask(() => {
        const target = next ? labelInput : editButton
        if (target?.isConnected) target.focus()
      })
  }
  createEffect(
    () => props.connection.label ?? "",
    (label) => {
      setAlias(label)
    }
  )
  const normalizedAlias = () => alias().trim()
  const changed = () =>
    normalizedAlias() !== (props.connection.label ?? "").trim()
  const accountName = () =>
    connectionAccountName(props.connection, props.fallbackLabel)
  const canReconnect = () =>
    canReconnectConnection(props.connection) || props.isAbandonedReconnect
  const identityStatusOverride = () => {
    if (props.isAbandonedReconnect) return t(msg("Reconnect required"))
    if (props.isAbandonedInitial) return t(msg("Sign-in wasn't finished"))
    return undefined
  }

  return (
    <div class="flex min-w-0 flex-col gap-3 p-3">
      <ConnectionAccountIdentity
        connection={props.connection}
        fallbackLabel={props.fallbackLabel}
        isDefault={props.isDefault}
        statusOverride={identityStatusOverride()}
      >
        <Show when={editing()}>
          <label class="relative mt-2 block">
            <span class="sr-only">
              <T>
                Label for <Var>{props.appName}</Var> account
              </T>
            </span>
            <Pencil class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={labelInput}
              value={alias()}
              onInput={(event) => setAlias(event.currentTarget.value)}
              maxlength={120}
              placeholder={t(msg("Optional label, e.g. Work"))}
              class="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </Show>
      </ConnectionAccountIdentity>
      <Show
        when={
          !props.connection.needsReconnect &&
          (props.isAbandonedReconnect ||
            ["EXPIRED", "FAILED", "INACTIVE", "REVOKED"].includes(
              props.connection.status
            ))
        }
      >
        <p class="text-xs leading-5 text-muted-foreground" role="status">
          <T>
            This account can't be used until you sign in again. Reconnect to
            restore access in place, or disconnect to remove it.
          </T>
        </p>
      </Show>
      <Show when={!props.connection.needsReconnect && props.isPendingInitial}>
        <p class="text-xs leading-5 text-muted-foreground" role="status">
          <T>
            This sign-in hasn't finished. Resume to try signing in again, or
            cancel to remove this attempt.
          </T>
        </p>
      </Show>
      <Show when={props.connection.needsReconnect}>
        <p class="text-sm text-destructive" role="status">
          <T>
            This sign-in was rejected. Reconnect this account to restore access
            for the agents and workflows that use it.
          </T>
        </p>
      </Show>
      <Show
        when={props.checkStatus === "valid" && !props.connection.needsReconnect}
      >
        <p class="text-sm text-muted-foreground" role="status">
          <T>Connection checked: ready to use.</T>
        </p>
      </Show>
      <Show when={props.failure}>
        {(failure) => <ManagerFailureNotice failure={failure()} />}
      </Show>
      <div class="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
        <Show when={props.canCheck}>
          <Button
            type="button"
            variant="outline"
            disabled={props.checking || props.disconnecting}
            onClick={props.onCheck}
          >
            <Show when={props.checking} fallback={<T>Check connection</T>}>
              <T>Checking connection</T>
            </Show>
          </Button>
        </Show>
        <Show when={canReconnect()}>
          <Button
            type="button"
            disabled={props.reconnecting || props.disconnecting}
            onClick={props.onReconnect}
          >
            <T>
              Reconnect <Var>{props.appName}</Var>
            </T>
          </Button>
        </Show>
        <Show when={props.isPendingInitial}>
          <Button
            type="button"
            disabled={props.reconnecting || props.disconnecting}
            onClick={props.onResumePending}
          >
            <T>Resume sign-in</T>
          </Button>
        </Show>
        <Show when={props.canMakeDefault && !editing()}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="h-auto min-h-11 max-w-full whitespace-normal py-2 text-muted-foreground"
            disabled={props.defaultBusy || props.disconnecting}
            aria-label={t(msg("Make {{account}} the default account"), {
              account: accountName(),
            })}
            onClick={props.onMakeDefault}
          >
            <Show
              when={!props.settingDefault}
              fallback={<Loader2 class="h-4 w-4 animate-spin" />}
            >
              <Star class="h-4 w-4" />
            </Show>
            <span>
              <T>Make default</T>
            </span>
          </Button>
        </Show>
        <Show when={!props.isPendingInitial}>
          <Show
            when={editing()}
            fallback={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-auto min-h-11 max-w-full whitespace-normal py-2 text-muted-foreground"
                ref={editButton}
                onKeyDown={ignoreHeldEnter}
                onClick={(event) => changeEditing(true, event)}
              >
                <Pencil class="h-4 w-4" />
                <Show fallback={<T>Add label</T>} when={props.connection.label}>
                  <T>Edit label</T>
                </Show>
              </Button>
            }
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="h-auto min-h-11 max-w-full whitespace-normal py-2"
              onClick={(event) => {
                setAlias(props.connection.label ?? "")
                changeEditing(false, event)
              }}
            >
              <T>Cancel</T>
            </Button>
            <Button
              variant="outline"
              size="sm"
              class="h-auto min-h-11 max-w-full whitespace-normal py-2"
              disabled={!changed() || props.updating}
              onClick={(event) => {
                props.onSave(normalizedAlias())
                changeEditing(false, event)
              }}
            >
              <Show
                when={!props.updating}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                {/* An empty label removes it: the account goes back to its
                    own name (DITTO-3798). */}
                <Show
                  when={props.connection.label?.trim() && !normalizedAlias()}
                  fallback={<T>Save label</T>}
                >
                  <T>Remove label</T>
                </Show>
              </Show>
            </Button>
          </Show>
        </Show>
        <Button
          variant="ghost"
          size="sm"
          class="h-auto min-h-11 max-w-full whitespace-normal py-2 text-muted-foreground hover:text-destructive"
          disabled={props.disconnecting}
          aria-label={
            props.isPendingInitial
              ? t(msg("Cancel {{account}} sign-in"), {
                  account: accountName(),
                })
              : t(msg("Disconnect {{account}}"), {
                  account: accountName(),
                })
          }
          onClick={props.onDisconnect}
        >
          <Show
            when={!props.disconnecting}
            fallback={<Loader2 class="h-4 w-4 animate-spin" />}
          >
            <Unplug class="h-4 w-4" />
          </Show>
          <span>
            <Show
              when={!props.isPendingInitial}
              fallback={<T>Cancel sign-in</T>}
            >
              <T>Disconnect</T>
            </Show>
          </span>
        </Button>
      </div>
    </div>
  )
}

const privateConnectionName = (
  connection: ComposioConnection,
  fallback: string
): string => {
  if (connection.label?.trim()) return connection.label.trim()
  if (connection.identity?.email.trim()) {
    return maskEmail(connection.identity.email.trim())
  }
  if (connection.identity?.name.trim()) return connection.identity.name.trim()
  if (connection.alias.includes("@")) return maskEmail(connection.alias)
  return connection.alias.trim() || fallback
}

const CatalogSkeleton: Component<{ view: CatalogView }> = (props) => (
  <div
    class={
      props.view === "list"
        ? "space-y-1"
        : "grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
    }
    aria-hidden="true"
  >
    <For each={[1, 2, 3, 4, 5, 6]}>
      {() => (
        <Skeleton
          class={
            props.view === "list"
              ? "h-[72px] w-full rounded-lg"
              : "h-44 w-full rounded-xl"
          }
        />
      )}
    </For>
  </div>
)

export default AppCatalog
