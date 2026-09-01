import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Grid2X2,
  List,
  Loader2,
  Search,
  Star,
  Unplug,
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
} from "solid-js"
import { toast } from "sonner-solid"
import type { ComposioApp, ComposioAppConnectionStatus } from "@/api/composio"
import {
  useComposioApps,
  useConnectComposioApp,
  useDisconnectComposioApp,
} from "@/hooks/useComposioApps"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import AppIcon from "./AppIcon"
import { Button } from "../ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu"
import { Skeleton } from "../ui/skeleton"

type CatalogView = "list" | "cards"
type StatusFilter = "" | ComposioAppConnectionStatus

const VIEW_STORAGE_KEY = "apps:catalog-view"
const COMPOSIO_CONNECTION_COMPLETE_KEY = "apps:composio-connection-complete"
const COMPOSIO_CALLBACK_PARAM = "composio_connection"
const PAGE_SIZE = 50

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "connected", label: "Connected" },
  { value: "needs_attention", label: "Needs attention" },
  { value: "connecting", label: "Connecting" },
  { value: "available", label: "Available" },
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
}

type ActiveConnectionPopup = {
  slug: string
  connectedAccountId: string
  pollTimer: number
  cleanupTimer?: number
  completed: boolean
}

const CatalogFilterMenu: Component<{
  label: string
  value: string
  options: CatalogFilterOption[]
  onChange: (value: string) => void
  class?: string
}> = (props) => {
  const selectedLabel = () =>
    props.options.find((option) => option.value === props.value)?.label ??
    props.options[0]?.label

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={props.label}
        class={cn(
          "group flex h-11 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring data-[expanded]:bg-accent/50",
          props.class
        )}
      >
        <span class="truncate">{selectedLabel()}</span>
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
                <span class="truncate">{option.label}</span>
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const AppStatus: Component<{ status: ComposioAppConnectionStatus }> = (
  props
) => {
  return (
    <span
      class={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        props.status === "connected" &&
          "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        props.status === "needs_attention" &&
          "bg-destructive/10 text-destructive",
        props.status === "connecting" && "bg-primary/10 text-primary",
        props.status === "available" && "bg-muted text-muted-foreground"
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

export const AppCatalog: Component = () => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [searchInput, setSearchInput] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [status, setStatus] = createSignal<StatusFilter>("")
  const [category, setCategory] = createSignal("")
  const [featured, setFeatured] = createSignal(false)
  const [view, setViewSignal] = createSignal<CatalogView>(readView())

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
    limit: PAGE_SIZE,
  }))
  const connect = useConnectComposioApp()
  const disconnect = useDisconnectComposioApp()
  let activeConnectionPopup: ActiveConnectionPopup | undefined

  onMount(() => {
    const refreshCatalog = (event: StorageEvent) => {
      if (event.key === COMPOSIO_CONNECTION_COMPLETE_KEY) {
        if (activeConnectionPopup) {
          activeConnectionPopup.completed = true
          window.clearInterval(activeConnectionPopup.pollTimer)
          if (activeConnectionPopup.cleanupTimer !== undefined) {
            window.clearTimeout(activeConnectionPopup.cleanupTimer)
          }
          activeConnectionPopup = undefined
        }
        void catalog.refetch()
      }
    }
    window.addEventListener("storage", refreshCatalog)
    onCleanup(() => {
      window.removeEventListener("storage", refreshCatalog)
      if (!activeConnectionPopup) return
      window.clearInterval(activeConnectionPopup.pollTimer)
      if (activeConnectionPopup.cleanupTimer !== undefined) {
        window.clearTimeout(activeConnectionPopup.cleanupTimer)
      }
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

  const pages = createMemo(() => catalog.data?.pages ?? [])
  const apps = createMemo(() =>
    pages()
      .flatMap((page) => page.apps)
      // The backend omits these. Keep this guard so a stale client cache can
      // never surface a Ditto-internal setup queue to customers.
      .filter((app) => app.connectionStatus !== "setup_required")
  )
  const total = createMemo(() => pages()[0]?.total ?? 0)
  const categories = createMemo(() => pages()[0]?.categories ?? [])
  const categoryOptions = createMemo<CatalogFilterOption[]>(() => [
    { value: "", label: t(msg("All categories")) },
    ...categories().map((value) => ({ value, label: value })),
  ])

  const setView = (next: CatalogView) => {
    setViewSignal(next)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // The preference is optional when storage is unavailable.
    }
  }

  const handleConnect = (app: ComposioApp) => {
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
      { slug: app.slug },
      {
        onSuccess: ({ redirectUrl, connectedAccountId }) => {
          popup.location.href = redirectUrl

          const flow: ActiveConnectionPopup = {
            slug: app.slug,
            connectedAccountId,
            pollTimer: 0,
            completed: false,
          }
          flow.pollTimer = window.setInterval(() => {
            if (!popup.closed) return

            window.clearInterval(flow.pollTimer)
            // The completion marker is written immediately before the hosted
            // callback closes. Give its storage event a brief chance to reach
            // this tab before treating a closed popup as a cancelled flow.
            flow.cleanupTimer = window.setTimeout(() => {
              if (flow.completed) return
              if (activeConnectionPopup === flow) {
                activeConnectionPopup = undefined
              }
              disconnect.mutate(
                { slug: flow.slug, connectionId: flow.connectedAccountId },
                { onError: () => void catalog.refetch() }
              )
            }, 750)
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

  const handleDisconnect = (app: ComposioApp) => {
    const connection =
      app.connections.find((candidate) => candidate.status === "ACTIVE") ??
      app.connections[0]
    if (!connection) return
    showConfirmationDialog({
      title: t(msg("Disconnect {{name}}?"), { name: app.name }),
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
                t(msg("{{name}} disconnected."), { name: app.name })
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

      <div class="flex flex-col gap-2 sm:flex-row">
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

      <div class="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <p aria-live="polite" aria-atomic="true">
          <Show
            when={!catalog.isPending}
            fallback={<T>Loading app catalog…</T>}
          >
            <T>
              <Var>{total()}</Var> apps
            </T>
          </Show>
        </p>
        <p class="text-right">
          <T>Connection provided by Composio</T>
        </p>
      </div>

      <Show
        when={!catalog.isPending}
        fallback={<CatalogSkeleton view={view()} />}
      >
        <Show
          when={!catalog.isError}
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
            when={apps().length > 0}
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
                  : "grid gap-2 sm:grid-cols-2"
              )}
            >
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
                    onDisconnect={() => handleDisconnect(app)}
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
    </section>
  )
}

const CatalogApp: Component<{
  app: ComposioApp
  view: CatalogView
  connecting: boolean
  disconnecting: boolean
  onConnect: () => void
  onDisconnect: () => void
}> = (props) => {
  const connected = () => props.app.connectionStatus === "connected"
  const busy = () => props.connecting || props.disconnecting
  const actionLabel = () => {
    if (props.disconnecting) return "Disconnecting…"
    if (props.connecting || props.app.connectionStatus === "connecting")
      return "Connecting…"
    if (connected()) return "Disconnect"
    if (props.app.connectionStatus === "needs_attention") return "Reconnect"
    return props.app.noAuth ? "Enable" : "Connect"
  }

  return (
    <article
      class={cn(
        "group min-w-0 bg-background transition-colors hover:bg-muted/30",
        props.view === "list"
          ? "flex flex-col gap-3 p-3 sm:flex-row sm:items-center"
          : "flex min-h-52 flex-col rounded-lg border border-border p-4"
      )}
    >
      <div
        class={cn(
          "flex min-w-0 gap-3",
          props.view === "list" && "flex-1 items-center"
        )}
      >
        <AppIcon
          url={props.app.iconUrl}
          alt=""
          class={props.view === "list" ? "h-10 w-10" : "h-11 w-11"}
        />
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h3 class="truncate text-sm font-semibold text-foreground">
              {props.app.name}
            </h3>
            <AppStatus status={props.app.connectionStatus} />
          </div>
          <p
            class={cn(
              "mt-0.5 text-xs leading-5 text-muted-foreground",
              props.view === "list" ? "line-clamp-1" : "line-clamp-3"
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
            : "mt-auto justify-between pt-4"
        )}
      >
        <span class="whitespace-nowrap text-[11px] text-muted-foreground">
          <T>
            <Var>{props.app.toolCount}</Var> tools
          </T>
        </span>
        <Show
          when={!props.app.noAuth || connected()}
          fallback={
            <span class="inline-flex min-h-11 min-w-24 items-center justify-center gap-1.5 rounded-md bg-muted px-3 text-xs font-medium text-muted-foreground">
              <CheckCircle2 class="h-4 w-4" aria-hidden="true" />
              <T>Ready · no setup</T>
            </span>
          }
        >
          <Button
            variant={connected() ? "ghost" : "outline"}
            size="sm"
            class={cn(
              "min-h-11 min-w-24",
              connected() && "text-muted-foreground hover:text-destructive"
            )}
            disabled={busy() || props.app.connectionStatus === "connecting"}
            onClick={() =>
              connected() ? props.onDisconnect() : props.onConnect()
            }
          >
            <Show
              when={busy()}
              fallback={
                connected() ? (
                  <Unplug class="h-4 w-4" />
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

const CatalogSkeleton: Component<{ view: CatalogView }> = (props) => (
  <div
    class={props.view === "list" ? "space-y-1" : "grid gap-2 sm:grid-cols-2"}
    aria-hidden="true"
  >
    <For each={[1, 2, 3, 4, 5, 6]}>
      {() => (
        <Skeleton
          class={
            props.view === "list"
              ? "h-[72px] w-full rounded-lg"
              : "h-52 w-full rounded-lg"
          }
        />
      )}
    </For>
  </div>
)

export default AppCatalog
