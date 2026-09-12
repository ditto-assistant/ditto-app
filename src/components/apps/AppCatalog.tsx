import {
  AlertCircle,
  ArrowDownAZ,
  BrainCircuit,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Code2,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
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
  Search,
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
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js"
import { createMutable, modifyMutable, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import type {
  ComposioApp,
  ComposioAppConnectionStatus,
  ComposioCatalogSort,
  ComposioConnection,
} from "@/api/composio"
import {
  useComposioApps,
  useConnectComposioApp,
  useDisconnectComposioApp,
  useUpdateComposioConnectionAlias,
} from "@/hooks/useComposioApps"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import AppIcon from "./AppIcon"
import ConnectorLogo from "../connectors/ConnectorLogo"
import {
  compareCatalogSearchResults,
  presentComposioApp,
} from "./catalogPresentation"
import { Button } from "../ui/button"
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

type CatalogView = "list" | "cards"
type StatusFilter = "" | ComposioAppConnectionStatus
type CatalogIcon = Component<LucideProps>

export type NativeCatalogApp = {
  slug: string
  name: string
  description: string
  categories: string[]
  logoKey?: string
  connected: boolean
  onManage: () => void
}

const VIEW_STORAGE_KEY = "apps:catalog-view"
const COMPOSIO_CONNECTION_COMPLETE_KEY = "apps:composio-connection-complete"
const COMPOSIO_CALLBACK_PARAM = "composio_connection"
const GOOGLE_WORKSPACE_TOOLKIT_SLUGS = new Set([
  "gmail",
  "googlecalendar",
  "googledocs",
  "googledrive",
  "googlesheets",
])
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

const statusLabel = (status: ComposioAppConnectionStatus) => {
  if (status === "needs_attention") return "Needs attention"
  if (status === "connecting") return "Connecting"
  if (status === "connected") return "Connected"
  return "Available"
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

type ActiveConnectionPopup = {
  slug: string
  pollTimer: number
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

const AppStatus: Component<{
  status: ComposioAppConnectionStatus
  compact?: boolean
}> = (props) => {
  return (
    <span
      class={cn(
        "inline-flex items-center gap-1 text-[11px] font-medium",
        !props.compact && "rounded-full px-2 py-0.5",
        props.status === "connected" &&
          (props.compact
            ? "text-[var(--status-positive)]"
            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"),
        props.status === "needs_attention" &&
          (props.compact
            ? "text-destructive"
            : "bg-destructive/10 text-destructive"),
        props.status === "connecting" &&
          (props.compact ? "text-primary" : "bg-primary/10 text-primary"),
        props.status === "available" &&
          (props.compact
            ? "text-muted-foreground"
            : "bg-muted text-muted-foreground")
      )}
      aria-label={statusLabel(props.status)}
    >
      <Show when={props.status === "connected"}>
        <CheckCircle2 class="h-3 w-3" aria-hidden="true" />
      </Show>
      <Show when={props.status === "needs_attention"}>
        <AlertCircle class="h-3 w-3" aria-hidden="true" />
      </Show>
      <Show when={props.status === "connecting"}>
        <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
      </Show>
      {statusLabel(props.status)}
    </span>
  )
}

export const AppCatalog: Component<{
  nativeApps?: NativeCatalogApp[]
  onComposioGoogleConnected?: () => void
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [searchInput, setSearchInput] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [status, setStatus] = createSignal<StatusFilter>("")
  const [category, setCategory] = createSignal("")
  const [sort, setSort] = createSignal<ComposioCatalogSort>("popular")
  const [featured, setFeatured] = createSignal(false)
  const [view, setViewSignal] = createSignal<CatalogView>(readView())
  const [managedAppSlug, setManagedAppSlug] = createSignal<string>()
  const [connectionPopupOpen, setConnectionPopupOpen] = createSignal(false)

  createEffect(() => {
    const value = searchInput()
    const timer = window.setTimeout(() => setQuery(value.trim()), 250)
    onCleanup(() => window.clearTimeout(timer))
  })

  const catalog = useComposioApps(() => ({
    query: query(),
    status: status() || undefined,
    category: category() || undefined,
    featured: featured() || undefined,
    sort: sort(),
    limit: PAGE_SIZE,
    pollConnections: connectionPopupOpen(),
  }))
  const { user: authUser } = useAuth()
  const [catalogData, setCatalogData] = createSignal<typeof catalog.data>()
  let catalogUID = authUser()?.uid
  let lastCatalogData: typeof catalog.data | undefined
  let catalogDataUID = catalogUID
  createEffect(() => {
    const nextUID = authUser()?.uid
    const error = catalog.error
    const data =
      catalog.isSuccess && !catalog.isPlaceholderData && nextUID
        ? catalog.data
        : undefined
    if (!nextUID || nextUID !== catalogUID) {
      catalogUID = nextUID
      setCatalogData(undefined)
    }
    if (!nextUID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      setCatalogData(undefined)
      return
    }
    if (
      data === undefined ||
      (data === lastCatalogData && nextUID !== catalogDataUID)
    )
      return
    lastCatalogData = data
    catalogDataUID = nextUID
    setCatalogData(() => data)
  })
  const connect = useConnectComposioApp()
  const disconnect = useDisconnectComposioApp()
  const updateAlias = useUpdateComposioConnectionAlias()
  let activeConnectionPopup: ActiveConnectionPopup | undefined

  onMount(() => {
    const refreshCatalog = (event: StorageEvent) => {
      if (event.key === COMPOSIO_CONNECTION_COMPLETE_KEY) {
        const completedSlug = activeConnectionPopup?.slug
        if (activeConnectionPopup) {
          window.clearInterval(activeConnectionPopup.pollTimer)
          activeConnectionPopup = undefined
          setConnectionPopupOpen(false)
        }
        void catalog.refetch()
        if (
          completedSlug &&
          GOOGLE_WORKSPACE_TOOLKIT_SLUGS.has(completedSlug)
        ) {
          props.onComposioGoogleConnected?.()
        }
      }
    }
    window.addEventListener("storage", refreshCatalog)
    onCleanup(() => {
      window.removeEventListener("storage", refreshCatalog)
      if (!activeConnectionPopup) return
      window.clearInterval(activeConnectionPopup.pollTimer)
    })

    const callback = new URL(window.location.href).searchParams.get(
      COMPOSIO_CALLBACK_PARAM
    )
    if (callback !== "complete") return

    try {
      localStorage.setItem(
        COMPOSIO_CONNECTION_COMPLETE_KEY,
        new Date().toISOString()
      )
    } catch {
      // Refocusing the opener remains a status refresh fallback when storage
      // is unavailable.
    }
    window.close()

    // A normal browser tab cannot close itself. Leave it on the Apps page but
    // remove the callback marker so refreshes do not repeat completion logic.
    const cleanURL = new URL(window.location.href)
    cleanURL.searchParams.delete(COMPOSIO_CALLBACK_PARAM)
    window.history.replaceState(
      window.history.state,
      "",
      `${cleanURL.pathname}${cleanURL.search}${cleanURL.hash}`
    )
    void catalog.refetch()
  })

  const pages = createMemo(() => {
    // Subscribe before checking the owner. Auth can finish after mount; the
    // owner is assigned by the retention effect when real data arrives.
    const data = catalogData()
    return authUser()?.uid === catalogDataUID ? (data?.pages ?? []) : []
  })
  const appCache = new Map<string, ReturnType<typeof presentComposioApp>>()
  let appCacheUID = authUser()?.uid
  const apps = createMemo(() => {
    const nextUID = authUser()?.uid
    if (nextUID !== appCacheUID) {
      appCache.clear()
      appCacheUID = nextUID
    }
    const presented = pages()
      .flatMap((page) => page.apps)
      // The backend omits these. Keep this guard so a stale client cache can
      // never surface a Ditto-internal setup queue to customers.
      .filter((app) => app.connectionStatus !== "setup_required")
      .map(presentComposioApp)
      .map((app) => {
        const cached = appCache.get(app.slug)
        if (cached) {
          untrack(() => modifyMutable(cached, reconcile(app)))
          return cached
        }
        const stableApp = createMutable(app)
        appCache.set(app.slug, stableApp)
        return stableApp
      })

    const live = new Set(presented.map((app) => app.slug))
    for (const slug of appCache.keys())
      if (!live.has(slug)) appCache.delete(slug)

    return query()
      ? presented.toSorted((left, right) =>
          compareCatalogSearchResults(query(), left, right)
        )
      : presented
  })
  const nativeApps = createMemo(() => {
    const normalizedQuery = query().toLocaleLowerCase()
    return (props.nativeApps ?? []).filter((app) => {
      if (
        normalizedQuery &&
        !`${app.name} ${app.description}`
          .toLocaleLowerCase()
          .includes(normalizedQuery)
      ) {
        return false
      }
      if (status()) {
        const nativeStatus = app.connected ? "connected" : "available"
        if (status() !== nativeStatus) return false
      }
      if (category() && !app.categories.includes(category())) return false
      return true
    })
  })
  const total = createMemo(() => pages()[0]?.total ?? 0)
  const categories = createMemo(() => pages()[0]?.categories ?? [])
  const managedApp = createMemo(() =>
    apps().find((app) => app.slug === managedAppSlug())
  )
  const categoryOptions = createMemo<CatalogFilterOption[]>(() => {
    const values = new Set(categories())
    for (const app of props.nativeApps ?? []) {
      for (const value of app.categories) values.add(value)
    }
    return [
      { value: "", label: t(msg("All categories")), icon: Shapes },
      ...Array.from(values)
        .sort((left, right) => left.localeCompare(right))
        .map((value) => ({ value, label: value, icon: categoryIcon(value) })),
    ]
  })
  const visibleCount = createMemo(() => total() + nativeApps().length)
  const catalogPending = () =>
    catalogData() === undefined &&
    (catalog.isPending || catalog.isPlaceholderData)
  const catalogError = () => catalogData() === undefined && catalog.isError

  const setView = (next: CatalogView) => {
    setViewSignal(next)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // The preference is optional when storage is unavailable.
    }
  }

  const handleConnect = (app: ComposioApp, alias = "") => {
    // No-auth toolkits are already usable and must never enter Composio's
    // connected-account flow.
    if (app.noAuth || app.connectionStatus === "setup_required") return

    // Create the window in the click event's synchronous call stack so browser
    // popup blockers recognize it as user-initiated. The async mutation only
    // decides where that already-open window navigates. Scope the name to this
    // preview and toolkit so Chrome cannot reuse a stale OAuth window opened by
    // another deployment.
    const popupName = `ditto-composio-connect-${window.location.host}-${app.slug}`
    const popup = window.open("", popupName, "popup,width=560,height=760")
    if (!popup) {
      toast.error(
        t(msg("Allow pop-ups to connect {{name}}."), { name: app.name })
      )
      return
    }
    try {
      popup.opener = null
    } catch {
      // Some embedded browsers expose opener as read-only.
    }

    connect.mutate(
      { slug: app.slug, ...(alias.trim() ? { alias: alias.trim() } : {}) },
      {
        onSuccess: ({ redirectUrl }) => {
          popup.location.href = redirectUrl

          if (activeConnectionPopup) {
            window.clearInterval(activeConnectionPopup.pollTimer)
          }
          setConnectionPopupOpen(true)
          const startedAt = Date.now()

          const flow: ActiveConnectionPopup = {
            slug: app.slug,
            pollTimer: 0,
          }
          flow.pollTimer = window.setInterval(() => {
            if (!popup.closed && Date.now() - startedAt < 15 * 60_000) return

            window.clearInterval(flow.pollTimer)
            if (activeConnectionPopup === flow) {
              activeConnectionPopup = undefined
              setConnectionPopupOpen(false)
            }
            // A successful provider callback can close the hosted window before
            // its same-origin storage event reaches this tab. Never delete the
            // new account based only on popup closure: doing so can revoke a
            // completed connection. Refresh status instead; pending accounts
            // remain manageable even when the hosted flow is abandoned.
            void catalog.refetch()
          }, 250)
          activeConnectionPopup = flow
        },
        onError: () => {
          popup.close()
          toast.error(
            t(msg("Couldn't start the {{name}} connection."), {
              name: app.name,
            })
          )
        },
      }
    )
  }

  const handleDisconnect = (
    app: ComposioApp,
    connection: ComposioConnection
  ) => {
    const accountName = privateConnectionName(connection, "this account")
    showConfirmationDialog({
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
        disconnect.mutate(
          { slug: app.slug, connectionId: connection.id },
          {
            onSuccess: () =>
              toast.success(
                t(msg("{{account}} disconnected."), {
                  account: privateConnectionName(connection, app.name),
                })
              ),
            onError: () =>
              toast.error(
                t(msg("Couldn't disconnect {{name}}."), { name: app.name })
              ),
          }
        ),
    })
  }

  return (
    <section class="space-y-4" aria-labelledby="app-catalog-heading">
      <header class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div class="space-y-1">
          <h2
            id="app-catalog-heading"
            class="text-lg font-semibold tracking-tight"
          >
            <T>Apps</T>
          </h2>
          <p class="max-w-2xl text-sm text-muted-foreground">
            <T>
              Connect the services you use, then ask Ditto to work across them.
              The full catalog is available in Code Mode without filling every
              conversation with tool schemas.
            </T>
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
            aria-checked={view() === "list"}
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
            aria-checked={view() === "cards"}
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

      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap xl:flex-nowrap">
        <label class="relative min-w-0 flex-1">
          <span class="sr-only">
            <T>Search apps</T>
          </span>
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={searchInput()}
            onInput={(event) => setSearchInput(event.currentTarget.value)}
            placeholder={t(msg("Search thousands of apps…"))}
            class="h-11 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        <Button
          variant={featured() ? "secondary" : "outline"}
          class="h-11 shrink-0 justify-center px-3 sm:min-w-28"
          aria-pressed={featured()}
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
        <CatalogFilterMenu
          label={t(msg("App category"))}
          value={category()}
          options={categoryOptions()}
          onChange={setCategory}
          class="sm:w-56"
        />
      </div>

      <div class="text-xs text-muted-foreground">
        <p aria-live="polite" aria-atomic="true">
          <Show when={!catalogPending()} fallback={<T>Loading app catalog…</T>}>
            <T>
              <Var>{visibleCount()}</Var> apps
            </T>
          </Show>
        </p>
      </div>

      <Show
        when={!catalogPending()}
        fallback={<CatalogSkeleton view={view()} />}
      >
        <Show
          when={!catalogError()}
          fallback={
            <div
              class="rounded-lg border border-destructive/30 bg-destructive/5 p-4"
              role="alert"
            >
              <p class="text-sm font-medium text-foreground">
                <T>We couldn't load the app catalog.</T>
              </p>
              <Button
                variant="outline"
                size="sm"
                class="mt-3 min-h-11"
                onClick={() => void catalog.refetch()}
              >
                <T>Try again</T>
              </Button>
            </div>
          }
        >
          <Show
            when={nativeApps().length > 0 || apps().length > 0}
            fallback={
              <div class="rounded-lg border border-border py-10 text-center">
                <p class="text-sm font-medium text-foreground">
                  <T>No apps match these filters.</T>
                </p>
                <p class="mt-1 text-xs text-muted-foreground">
                  <T>Try a different search, status, or category.</T>
                </p>
              </div>
            }
          >
            <div
              class={cn(
                view() === "list"
                  ? "overflow-hidden rounded-lg border border-border divide-y divide-border"
                  : "grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
              )}
            >
              <For each={nativeApps()}>
                {(app) => <NativeCatalogAppRow app={app} view={view()} />}
              </For>
              <For each={apps()}>
                {(app) => (
                  <CatalogApp
                    app={app}
                    view={view()}
                    connecting={
                      connect.isPending && connect.variables?.slug === app.slug
                    }
                    disconnecting={
                      disconnect.isPending &&
                      disconnect.variables?.slug === app.slug
                    }
                    onConnect={() => handleConnect(app)}
                    onManage={() => setManagedAppSlug(app.slug)}
                  />
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={catalog.hasNextPage}>
        <div class="flex justify-center">
          <Button
            variant="outline"
            class="min-h-11 min-w-32"
            disabled={catalog.isFetchingNextPage}
            onClick={() => void catalog.fetchNextPage()}
          >
            <Show when={catalog.isFetchingNextPage}>
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            </Show>
            {catalog.isFetchingNextPage ? <T>Loading…</T> : <T>Load more</T>}
          </Button>
        </div>
      </Show>

      <Show when={managedApp()} keyed>
        {(app) => (
          <AccountManagerDialog
            app={app}
            open={managedAppSlug() === app.slug}
            connecting={
              connect.isPending && connect.variables?.slug === app.slug
            }
            disconnectingId={
              disconnect.isPending && disconnect.variables?.slug === app.slug
                ? disconnect.variables.connectionId
                : undefined
            }
            updatingId={
              updateAlias.isPending && updateAlias.variables?.slug === app.slug
                ? updateAlias.variables.connectionId
                : undefined
            }
            onOpenChange={(open) => !open && setManagedAppSlug(undefined)}
            onAddAccount={() => handleConnect(app)}
            onDisconnect={(connection) => handleDisconnect(app, connection)}
            onUpdateAlias={(connection, alias) =>
              updateAlias.mutate(
                { slug: app.slug, connectionId: connection.id, alias },
                {
                  onSuccess: () =>
                    toast.success(
                      t(msg("Account label saved for {{name}}."), {
                        name: app.name,
                      })
                    ),
                  onError: () =>
                    toast.error(t(msg("Couldn't save that account label."))),
                }
              )
            }
          />
        )}
      </Show>
    </section>
  )
}

const NativeCatalogAppRow: Component<{
  app: NativeCatalogApp
  view: CatalogView
}> = (props) => {
  const status = (): ComposioAppConnectionStatus =>
    props.app.connected ? "connected" : "available"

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
          <Show
            when={props.app.slug !== "github"}
            fallback={<Github class="h-5 w-5" aria-hidden="true" />}
          >
            <ConnectorLogo
              logoKey={props.app.logoKey}
              provider={props.app.slug}
              size={22}
              aria-label={`${props.app.name} logo`}
            />
          </Show>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h3 class="truncate text-sm font-semibold text-foreground">
              {props.app.name}
            </h3>
            <AppStatus status={status()} compact={props.view === "cards"} />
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
        </div>
      </div>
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
          onClick={props.app.onManage}
        >
          <T>Manage</T>
        </Button>
      </div>
    </article>
  )
}

const CatalogApp: Component<{
  app: ComposioApp
  view: CatalogView
  connecting: boolean
  disconnecting: boolean
  onConnect: () => void
  onManage: () => void
}> = (props) => {
  const connected = () => props.app.connectionStatus === "connected"
  const busy = () => props.connecting || props.disconnecting
  const actionLabel = () => {
    if (props.disconnecting) return "Updating…"
    if (props.connecting) return "Connecting…"
    if (props.app.connections.length > 0) return "Manage"
    return "Connect"
  }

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
        <AppIcon
          url={props.app.iconUrl}
          alt=""
          class={props.view === "list" ? "h-10 w-10" : "h-12 w-12 rounded-xl"}
        />
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h3 class="truncate text-sm font-semibold text-foreground">
              {props.app.name}
            </h3>
            <AppStatus
              status={props.app.connectionStatus}
              compact={props.view === "cards"}
            />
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
  )
}

const AccountManagerDialog: Component<{
  app: ComposioApp
  open: boolean
  connecting: boolean
  disconnectingId?: string
  updatingId?: string
  onOpenChange: (open: boolean) => void
  onAddAccount: () => void
  onDisconnect: (connection: ComposioConnection) => void
  onUpdateAlias: (connection: ComposioConnection, alias: string) => void
}> = (props) => {
  const t = useT()
  const activeConnections = () =>
    props.app.connections.filter((connection) => connection.status === "ACTIVE")
  const atAccountLimit = () =>
    activeConnections().length >= props.app.maxConnections

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[min(48rem,calc(100dvh-2rem))] overflow-y-auto sm:max-w-2xl">
        <DialogHeader class="pr-8">
          <div class="flex items-center gap-3 text-left">
            <AppIcon
              url={props.app.iconUrl}
              alt=""
              class="h-11 w-11 shrink-0"
            />
            <div class="min-w-0">
              <DialogTitle class="truncate">
                <T>
                  Manage <Var>{props.app.name}</Var> accounts
                </T>
              </DialogTitle>
              <DialogDescription class="mt-1 text-pretty">
                <T>
                  Connected accounts are identified automatically. Add another
                  whenever you need one; labels are optional.
                </T>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div class="divide-y divide-border rounded-lg border border-border">
          <For each={props.app.connections}>
            {(connection, index) => (
              <ConnectionAccountRow
                appName={props.app.name}
                connection={connection}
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
                onSave={(alias) => props.onUpdateAlias(connection, alias)}
                onDisconnect={() => props.onDisconnect(connection)}
              />
            )}
          </For>
        </div>

        <div class="flex flex-col gap-3 rounded-lg bg-muted/45 p-4 sm:flex-row sm:items-center sm:justify-between">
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
            class="min-h-11 shrink-0"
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
  connection: ComposioConnection
  fallbackLabel: string
  updating: boolean
  disconnecting: boolean
  onSave: (alias: string) => void
  onDisconnect: () => void
}> = (props) => {
  const t = useT()
  const [alias, setAlias] = createSignal(props.connection.label ?? "")
  const [editing, setEditing] = createSignal(false)
  const [emailRevealed, setEmailRevealed] = createSignal(false)
  createEffect(() => setAlias(props.connection.label ?? ""))
  const normalizedAlias = () => alias().trim()
  const changed = () =>
    normalizedAlias() !== (props.connection.label ?? "").trim()
  const active = () => props.connection.status === "ACTIVE"
  const email = () => props.connection.identity?.email.trim() ?? ""
  const identityName = () => props.connection.identity?.name.trim() ?? ""
  const storedAlias = () => props.connection.alias.trim()
  const accountName = () =>
    (props.connection.label ?? "").trim() ||
    (storedAlias().includes("@") ? "" : storedAlias()) ||
    identityName() ||
    props.fallbackLabel
  const privateEmail = () => (emailRevealed() ? email() : maskEmail(email()))

  return (
    <div class="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
      <div class="flex min-w-0 flex-1 items-center gap-3">
        <span
          class={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground",
            active() && "text-foreground"
          )}
        >
          <Users class="h-4 w-4" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex min-h-6 items-center gap-1.5">
            <span class="truncate text-sm font-medium text-foreground">
              {accountName()}
            </span>
          </div>
          <Show
            when={email()}
            fallback={
              <Show when={identityName() && identityName() !== accountName()}>
                <p class="truncate text-xs text-muted-foreground">
                  {identityName()}
                </p>
              </Show>
            }
          >
            <button
              type="button"
              class="mt-0.5 inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={
                emailRevealed()
                  ? t(msg("Hide account email"))
                  : t(msg("Reveal account email"))
              }
              onClick={() => setEmailRevealed((value) => !value)}
            >
              <span class="truncate">{privateEmail()}</span>
              <Show
                when={emailRevealed()}
                fallback={<Eye class="h-3.5 w-3.5 shrink-0" />}
              >
                <EyeOff class="h-3.5 w-3.5 shrink-0" />
              </Show>
            </button>
          </Show>
          <p class="mt-1 text-[11px] text-muted-foreground">
            {active() ? <T>Ready to use</T> : props.connection.status}
          </p>
          <Show when={editing()}>
            <label class="relative mt-2 block">
              <span class="sr-only">
                <T>
                  Label for <Var>{props.appName}</Var> account
                </T>
              </span>
              <Pencil class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={alias()}
                onInput={(event) => setAlias(event.currentTarget.value)}
                maxLength={120}
                placeholder={t(msg("Optional label, e.g. Work"))}
                class="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          </Show>
        </div>
      </div>
      <div class="flex items-center justify-end gap-2">
        <Show
          when={editing()}
          fallback={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-10 text-muted-foreground"
              onClick={() => setEditing(true)}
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
            class="min-h-10"
            onClick={() => {
              setAlias(props.connection.label ?? "")
              setEditing(false)
            }}
          >
            <T>Cancel</T>
          </Button>
          <Button
            variant="outline"
            size="sm"
            class="min-h-10"
            disabled={!normalizedAlias() || !changed() || props.updating}
            onClick={() => {
              props.onSave(normalizedAlias())
              setEditing(false)
            }}
          >
            <Show
              when={!props.updating}
              fallback={<Loader2 class="h-4 w-4 animate-spin" />}
            >
              <T>Save label</T>
            </Show>
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="sm"
          class="min-h-10 text-muted-foreground hover:text-destructive"
          disabled={props.disconnecting}
          aria-label={t(msg("Disconnect {{account}}"), {
            account: accountName(),
          })}
          onClick={props.onDisconnect}
        >
          <Show
            when={!props.disconnecting}
            fallback={<Loader2 class="h-4 w-4 animate-spin" />}
          >
            <Unplug class="h-4 w-4" />
          </Show>
          <span class="hidden sm:inline">
            <T>Disconnect</T>
          </span>
        </Button>
      </div>
    </div>
  )
}

const maskEmail = (email: string): string => {
  const at = email.lastIndexOf("@")
  if (at <= 0 || at === email.length - 1) return "••••••"
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  return `${local.slice(0, 1)}${"•".repeat(Math.min(Math.max(local.length - 1, 4), 8))}@${domain}`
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
