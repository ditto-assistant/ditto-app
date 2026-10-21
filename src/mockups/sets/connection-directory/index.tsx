import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { ChevronRight, Grid2X2, List, Plus } from "lucide-solid"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import AppCatalog, { type NativeCatalogApp } from "@/components/apps/AppCatalog"
import {
  SettingsAppDialog,
  SettingsAppStatusPill,
} from "@/components/modals/Settings/SettingsAppShell"
import { V2DirectorySearch } from "@/components/v2/V2DirectorySearch"
import { V2SettingsIntro } from "@/components/v2/V2SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { defineMockupSet, usePlayback } from "../../define"
import { type App, createScenario } from "./scenario"
import {
  AppAccess,
  AppRow,
  appStatus,
  AppTile,
  Details,
  Logo,
} from "./components"
import inventory from "./inventory.json"

type Layout = "today" | "connect-first" | "one-directory" | "connection-desk"
const categories = [
  "All apps",
  "Communication",
  "Productivity",
  "Sports",
  "Developer tools",
]

function Directory(props: { layout: Layout }) {
  const scenario = createScenario()
  usePlayback(scenario.timeline, { autoplay: false })
  const [query, setQuery] = createSignal("")
  const [category, setCategory] = createSignal("All apps")
  const [screen, setScreen] = createSignal("connect")
  const [filter, setFilter] = createSignal("all")
  const [selected, setSelected] = createSignal("")
  const [limit, setLimit] = createSignal(7)
  const [map, setMap] = createSignal(false)
  const [display, setDisplay] = createSignal<"tiles" | "list">(
    new URL(location.href).searchParams.get("view") === "list"
      ? "list"
      : "tiles"
  )
  const changeDisplay = (value: "tiles" | "list") => {
    setDisplay(value)
    const url = new URL(location.href)
    url.searchParams.set("view", value)
    history.replaceState(history.state, "", url)
  }
  const selectedApp = createMemo(
    () =>
      scenario.apps().find((app) => app.id === selected()) ??
      (scenario.oauthReceipt()?.id === selected()
        ? scenario.oauthReceipt()
        : undefined)
  )
  const filtered = createMemo(() =>
    scenario
      .apps()
      .filter(
        (app) =>
          `${app.name} ${app.description}`
            .toLowerCase()
            .includes(query().toLowerCase()) &&
          (category() === "All apps" || category() === app.category) &&
          (filter() !== "attention" || app.status === "attention") &&
          (filter() !== "connected" || app.accounts.length > 0)
      )
  )
  const connected = createMemo(() =>
    scenario.apps().filter((app) => app.accounts.length > 0)
  )
  const candidates = createMemo(() =>
    filtered().filter((app) => !app.accounts.length && !app.paused)
  )
  const open = (app: App) => {
    if (!app.unavailable) setSelected(app.id)
  }
  // Mockup URL only; production routes belong to the parallel deep-link task.
  onMount(() => {
    const app = new URL(location.href).searchParams.get("connector")
    if (scenario.apps().some((item) => item.id === app && !item.unavailable))
      setSelected(app!)
  })
  const nativeRows = createMemo<NativeCatalogApp[]>(() =>
    scenario.apps().map((app) => ({
      slug: app.id,
      name: app.name,
      description: app.unavailable ?? app.description,
      categories: [app.category],
      logoKey: app.logo,
      icon: <Logo app={app} />,
      connected: app.accounts.length > 0,
      status: appStatus(app),
      manageOnly: app.paused,
      onManage: app.unavailable ? undefined : () => open(app),
    }))
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  })
  const filters = () => (
    <div class="space-y-3">
      <V2DirectorySearch
        value={query()}
        onInput={(value) => {
          setQuery(value)
          setLimit(7)
        }}
        placeholder="Find an app to connect…"
        ariaLabel="Find any app"
      />
      <div
        class="flex flex-wrap gap-1"
        role="group"
        aria-label="App categories"
      >
        <For each={categories}>
          {(name) => (
            <Button
              variant={category() === name ? "secondary" : "ghost"}
              class="min-h-11 whitespace-normal text-left"
              aria-pressed={category() === name}
              onClick={() => {
                setCategory(name)
                setLimit(7)
              }}
            >
              {name}
            </Button>
          )}
        </For>
      </div>
    </div>
  )
  const rows = (list: App[], emptyLabel = "No apps match") => (
    <div
      class={
        props.layout === "one-directory" && display() === "tiles"
          ? "grid min-w-0 grid-cols-1 gap-3 @min-[720px]:grid-cols-2 @min-[1080px]:grid-cols-3"
          : "divide-y divide-border"
      }
      data-testid="connector-results"
      data-view={props.layout === "one-directory" ? display() : "list"}
    >
      <For each={list.slice(0, limit())}>
        {(app) => (
          <Show
            when={props.layout === "one-directory" && display() === "tiles"}
            fallback={<AppRow app={app} onOpen={() => open(app)} />}
          >
            <AppTile app={app} onOpen={() => open(app)} />
          </Show>
        )}
      </For>
      <Show when={!list.length}>
        <div class="py-6">
          <h3 class="font-semibold">{emptyLabel}</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            Try another name or category. Some apps may be unavailable for this
            account.
          </p>
          <Button
            variant="ghost"
            class="mt-2 min-h-11"
            onClick={() => {
              setQuery("")
              setCategory("All apps")
              setFilter("all")
            }}
          >
            Clear filters
          </Button>
        </div>
      </Show>
      <Show when={list.length > limit()}>
        <Button
          variant="outline"
          class="my-4 min-h-11"
          onClick={() => setLimit(limit() + 7)}
        >
          Show more apps
        </Button>
      </Show>
    </div>
  )
  const heading = (title: string, sub: string) => (
    <div class="mb-3 mt-7">
      <h2 class="text-lg font-semibold">{title}</h2>
      <p class="mt-1 text-sm text-muted-foreground">{sub}</p>
    </div>
  )
  const resetConnect = () => {
    setScreen("connect")
    setFilter("all")
    setQuery("")
    setCategory("All apps")
  }
  return (
    <div
      class="v2-portal-scope @container mx-auto w-full max-w-6xl p-4 text-foreground @min-[640px]:p-8"
      data-testid={`directory-${props.layout}`}
    >
      <aside
        aria-label="Prototype controls"
        class="mb-7 flex flex-wrap items-center gap-2 border-b border-border pb-4 text-xs text-muted-foreground"
      >
        <span>Synthetic account</span>
        <select
          class="min-h-11 max-w-full rounded-md border border-border bg-background px-2 text-foreground"
          aria-label="Account scenario"
          value={scenario.state.preset}
          onChange={(event) => {
            scenario.selectScenario(event.currentTarget.value)
            setSelected("")
          }}
        >
          <option value="mixed">Mixed connections</option>
          <option value="empty">No connections</option>
          <Show when={props.layout !== "today"}>
            <option value="oauth">With DittoBench OAuth</option>
          </Show>
        </select>
        <label class="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={scenario.state.chatEnabled}
            onChange={(event) =>
              scenario.setState("chatEnabled", event.currentTarget.checked)
            }
          />
          Chat feature enabled
        </label>
        <Button
          variant="ghost"
          class="min-h-11 text-xs"
          onClick={() => setMap(!map())}
          aria-expanded={map()}
        >
          Inventory & comparison
        </Button>
      </aside>
      <Show when={map()}>
        <section class="mb-8 space-y-3 border-b border-border pb-6">
          <h2 class="text-lg font-semibold">
            Same capabilities, different structure
          </h2>
          <p class="max-w-prose text-sm">
            A puts setup first and management one click away. B puts both on one
            page. C keeps the app list beside its detail. All preserve account,
            history, tools and access boundaries. The full inventory and
            nothing-dropped map are in this set’s README on the draft PR.
          </p>
          <p class="text-sm">
            Today: 3 list views + app details + Browse-only access. A: 2 pages +
            details + access. B: 1 page + details + access. C: 1 list/detail
            workspace + access.
          </p>
          <div
            class="max-h-96 max-w-full overflow-auto"
            tabindex="0"
            aria-label="Nothing-dropped map"
          >
            <table class="w-full min-w-[900px] border-collapse text-left text-xs">
              <caption class="py-3 text-left">
                {inventory.length} source control and flow families. Personal
                account scope and provider permissions stay authoritative.
              </caption>
              <thead>
                <tr>
                  <For
                    each={[
                      "Control / flow",
                      "Today",
                      "Job",
                      "Frequency",
                      "A",
                      "B",
                      "C",
                    ]}
                  >
                    {(label) => (
                      <th scope="col" class="border-b border-border p-2">
                        {label}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={inventory}>
                  {(row) => (
                    <tr>
                      <For each={row}>
                        {(cell) => (
                          <td class="border-b border-border p-2 align-top">
                            {cell}
                          </td>
                        )}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </section>
      </Show>
      <p class="mb-3 text-sm text-muted-foreground">
        Settings / {props.layout === "today" ? "Apps & services" : "Connectors"}
      </p>
      <V2SettingsIntro
        headingLevel={1}
        title={props.layout === "today" ? "Apps & services" : "Connectors"}
        description={
          props.layout === "today"
            ? undefined
            : props.layout === "connection-desk"
              ? "Choose an app. Connect it or manage its accounts here."
              : "Connect the apps you use. Manage their accounts and access here."
        }
        action={
          props.layout === "connect-first" ? (
            <Button class="min-h-11" onClick={resetConnect}>
              <Plus />
              Connect an app
            </Button>
          ) : props.layout === "one-directory" ? (
            <Button
              class="min-h-11"
              onClick={() =>
                document
                  .getElementById("add-apps")
                  ?.scrollIntoView({ behavior: "instant", block: "start" })
              }
            >
              <Plus />
              Connect an app
            </Button>
          ) : undefined
        }
      />
      <Show when={scenario.state.phase === "loading"}>
        <div class="my-4 space-y-2" role="status">
          <p class="text-sm">Refreshing connections…</p>
          <Skeleton class="h-10 w-full" />
        </div>
      </Show>
      <Show when={scenario.state.phase === "error"}>
        <div
          class="my-4 flex flex-wrap items-center justify-between gap-3 border-y border-border py-4"
          role="alert"
        >
          <p class="text-sm">
            Some statuses couldn’t be refreshed. Your last loaded connections
            remain available.
          </p>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() => scenario.setState("phase", "ready")}
          >
            Try again
          </Button>
        </div>
      </Show>
      <Show when={scenario.notice() && !selectedApp()}>
        <p role="status" class="my-4 text-sm">
          {scenario.notice()}
        </p>
      </Show>
      <Show when={props.layout === "today"}>
        <QueryClientProvider client={client}>
          <div class="mt-6">
            <AppCatalog
              connectionDirectory
              nativeApps={nativeRows()}
              onDirectoryViewChange={setScreen}
            />
          </div>
        </QueryClientProvider>
        <Show when={screen() === "browse"}>
          <AppAccess scenario={scenario} />
        </Show>
      </Show>
      <Show when={props.layout === "connect-first"}>
        <nav class="my-6 flex flex-wrap gap-2" aria-label="Connection jobs">
          <Button
            class="min-h-11"
            variant={screen() === "connect" ? "secondary" : "ghost"}
            aria-pressed={screen() === "connect"}
            onClick={() => {
              setScreen("connect")
              setFilter("all")
            }}
          >
            Connect an app
          </Button>
          <Button
            class="min-h-11"
            variant={screen() === "manage" ? "secondary" : "ghost"}
            aria-pressed={screen() === "manage"}
            onClick={() => {
              setScreen("manage")
              setFilter("all")
            }}
          >
            Manage connections ({connected().length})
          </Button>
        </nav>
        {filters()}
        <Show
          when={screen() === "connect"}
          fallback={
            <>
              {heading(
                "Manage connections",
                "Accounts, reconnects and permissions for your apps."
              )}
              <Button
                variant="ghost"
                class="min-h-11"
                aria-pressed={filter() === "attention"}
                onClick={() =>
                  setFilter(filter() === "attention" ? "all" : "attention")
                }
              >
                Needs attention
              </Button>
              {rows(
                filtered().filter((app) => !!query() || app.accounts.length > 0)
              )}
            </>
          }
        >
          {heading(
            "Choose an app to connect",
            "Review what it adds, then choose an account."
          )}
          {rows(query() ? filtered() : candidates())}
          <Show when={connected().length}>
            <p class="mt-4 text-sm text-muted-foreground">
              Already connected? Add another account from Manage connections.
            </p>
          </Show>
        </Show>
      </Show>
      <Show when={props.layout === "one-directory"}>
        <div
          class="mt-5 flex items-center justify-end gap-1"
          role="group"
          aria-label="Connector display"
        >
          <Button
            variant={display() === "tiles" ? "secondary" : "ghost"}
            class="min-h-11"
            aria-pressed={display() === "tiles"}
            onClick={() => changeDisplay("tiles")}
          >
            <Grid2X2 />
            Tiles
          </Button>
          <Button
            variant={display() === "list" ? "secondary" : "ghost"}
            class="min-h-11"
            aria-pressed={display() === "list"}
            onClick={() => changeDisplay("list")}
          >
            <List />
            List
          </Button>
        </div>
        <div class="mt-6">{filters()}</div>
        {heading(
          "Your connections",
          "Manage accounts or review an app that needs attention."
        )}
        <Show
          when={connected().length}
          fallback={
            <p class="py-4 text-sm text-muted-foreground">
              No connections yet. Choose your first app below.
            </p>
          }
        >
          {rows(
            filtered().filter((app) => app.accounts.length > 0),
            "No connected apps match"
          )}
        </Show>
        <section id="add-apps" class="scroll-mt-8">
          {heading(
            "Connect an app",
            "New apps and their capabilities, without switching views."
          )}
          {rows(candidates(), "No new apps match")}
        </section>
      </Show>
      <Show when={props.layout === "connection-desk"}>
        <div class="mt-6 grid min-w-0 gap-8 @min-[800px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <section
            class="min-w-0"
            classList={{ "hidden @min-[800px]:block": !!selectedApp() }}
          >
            {filters()}
            <div
              class="my-3 flex flex-wrap gap-1"
              role="group"
              aria-label="Connection filter"
            >
              <For
                each={[
                  ["all", "All apps"],
                  ["connected", "Connected"],
                  ["attention", "Needs attention"],
                ]}
              >
                {([id, label]) => (
                  <Button
                    variant={filter() === id ? "secondary" : "ghost"}
                    class="min-h-11"
                    aria-pressed={filter() === id}
                    onClick={() => setFilter(id)}
                  >
                    {label}
                  </Button>
                )}
              </For>
            </div>
            <div class="divide-y divide-border">
              <For each={filtered().slice(0, limit())}>
                {(app) => (
                  <button
                    type="button"
                    class="flex min-h-20 w-full items-center gap-3 px-2 py-4 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
                    classList={{ "bg-accent": selected() === app.id }}
                    disabled={!!app.unavailable}
                    onClick={() => open(app)}
                    aria-label={`Select ${app.name}`}
                  >
                    <Logo app={app} />
                    <span class="min-w-0 flex-1">
                      <span class="block font-semibold">{app.name}</span>
                      <span class="block text-xs text-muted-foreground">
                        {app.unavailable ??
                          (app.paused
                            ? "Manage existing access"
                            : app.accounts.length
                              ? `${app.accounts.length} ${app.accounts.length === 1 ? "account" : "accounts"} · Manage`
                              : "Connect")}
                      </span>
                    </span>
                    <Show when={!app.unavailable}>
                      <ChevronRight class="size-4 shrink-0" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
            <Show when={filtered().length > limit()}>
              <Button
                variant="outline"
                class="mt-4 min-h-11"
                onClick={() => setLimit(limit() + 7)}
              >
                Show more apps
              </Button>
            </Show>
            <Show when={!filtered().length}>
              <p class="py-6 text-sm">
                No apps match. Try another search or category.
              </p>
            </Show>
          </section>
          <section class="min-w-0 @min-[800px]:border-l @min-[800px]:border-border @min-[800px]:pl-8">
            <Show
              when={selectedApp()}
              keyed
              fallback={
                <div class="py-8">
                  <Plus class="mb-4 size-7" />
                  <h2 class="text-xl font-semibold">
                    Which app would you like to connect?
                  </h2>
                  <p class="mt-2 max-w-prose text-sm text-muted-foreground">
                    Choose an app for its accounts, capabilities and setup.
                    Connected apps stay in the same list.
                  </p>
                  <Button
                    class="mt-5 min-h-11"
                    onClick={() =>
                      setSelected(
                        scenario
                          .apps()
                          .find(
                            (app) => !app.unavailable && !app.accounts.length
                          )?.id ?? ""
                      )
                    }
                  >
                    Connect an app
                  </Button>
                </div>
              }
            >
              {(app) => (
                <>
                  <div class="mb-6 flex items-center gap-3">
                    <Logo app={app} />
                    <div>
                      <h2 class="text-xl font-semibold">{app.name}</h2>
                      <SettingsAppStatusPill status={appStatus(app)} compact />
                    </div>
                  </div>
                  <Details
                    app={app}
                    scenario={scenario}
                    onClose={() => setSelected("")}
                  />
                </>
              )}
            </Show>
          </section>
        </div>
      </Show>
      <Show when={props.layout !== "connection-desk" && selectedApp()}>
        <SettingsAppDialog
          open={!!selectedApp()}
          onOpenChange={(value) => {
            if (!value) setSelected("")
          }}
          icon={
            <Show when={selectedApp()}>{(app) => <Logo app={app()} />}</Show>
          }
          name={selectedApp()?.name ?? ""}
          status={selectedApp() ? appStatus(selectedApp()!) : "available"}
          description="Synthetic design preview · no provider requests"
        >
          <Show when={selectedApp()} keyed>
            {(app) => <Details app={app} scenario={scenario} />}
          </Show>
        </SettingsAppDialog>
      </Show>
      <footer class="mt-10 border-t border-border pt-4 text-xs text-muted-foreground">
        Interactive design study. Connections are simulated. Existing approval
        policies remain in force. Fits the combined Settings destination in
        DITTO-1192; no full settings migration is included.
      </footer>
    </div>
  )
}
export default defineMockupSet({
  title: "Connectors",
  issue: "DITTO-1191",
  summary:
    "Connectors naming trial. Ditto app discovery is deferred and hidden. Select With DittoBench OAuth to see an existing authorization in the normal list. Today retains the incumbent view.",
  versions: [
    {
      id: "today",
      label: "Today",
      idea: "The shipped AppCatalog starts on Connected; Browse reveals new connections and app access.",
      component: () => <Directory layout="today" />,
    },
    {
      id: "connect-first",
      label: "A · Connect first",
      idea: "Setup is the default page; Manage connections handles accounts. Strong setup focus, but management needs a page switch.",
      component: () => <Directory layout="connect-first" />,
    },
    {
      id: "one-directory",
      label: "B · One directory",
      idea: "Selected: one Connectors page with compact tiles or a list. Ditto app discovery is hidden; existing Ditto OAuth connections appear in the normal list.",
      component: () => <Directory layout="one-directory" />,
    },
    {
      id: "connection-desk",
      label: "C · Connection desk",
      idea: "A persistent app list opens inline details on desktop and a detail page on mobile. Strong direct entry; less space for each pane.",
      component: () => <Directory layout="connection-desk" />,
    },
  ],
})
