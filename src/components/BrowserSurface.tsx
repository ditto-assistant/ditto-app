import {
  createEffect,
  createResource,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { ExternalLink, KeyRound, Monitor, RefreshCw } from "lucide-solid"
import {
  activateBrowserTab,
  type BrowserSession,
  type BrowserTab,
  browserViewURL,
  createBrowserSession,
  listBrowserTabs,
} from "@/api/browserSessions"
import { Button } from "@/components/ui/button"

export default function BrowserSurface() {
  const [generation, setGeneration] = createSignal(1)
  const [disconnected, setDisconnected] = createSignal(false)
  const [viewSession, setViewSession] = createSignal<BrowserSession>()
  const [tabs, setTabs] = createSignal<BrowserTab[]>([])
  const [selectedTabID, setSelectedTabID] = createSignal("")
  const [knownTabIDs, setKnownTabIDs] = createSignal(new Set<string>())
  const [switchingTab, setSwitchingTab] = createSignal(false)
  const [session] = createResource(generation, async () => {
    setDisconnected(false)
    return createBrowserSession()
  })

  createEffect(() => {
    const value = session()
    if (value) setViewSession(value)
  })

  const switchToTab = async (tabID: string) => {
    if (!tabID || switchingTab()) return
    setSwitchingTab(true)
    try {
      const value = await activateBrowserTab(tabID)
      setSelectedTabID(tabID)
      setViewSession(value)
      setDisconnected(false)
    } finally {
      setSwitchingTab(false)
    }
  }

  const refreshTabs = async () => {
    if (!viewSession()) return
    try {
      const nextTabs = await listBrowserTabs()
      const previousIDs = knownTabIDs()
      const newTabs = nextTabs.filter((tab) => !previousIDs.has(tab.id))
      const selectedStillExists = nextTabs.some(
        (tab) => tab.id === selectedTabID()
      )
      setTabs(nextTabs)
      setKnownTabIDs(new Set(nextTabs.map((tab) => tab.id)))

      // OAuth providers and other sites commonly open a separate window. Follow
      // the newest page automatically so the user can finish the flow in-place.
      const destination =
        newTabs.at(-1) ??
        (!selectedStillExists
          ? (nextTabs.find((tab) => tab.active) ?? nextTabs[0])
          : undefined)
      if (destination && destination.id !== selectedTabID()) {
        await switchToTab(destination.id)
      }
    } catch {
      // A brief tab-enumeration failure must not tear down the active live view.
    }
  }

  const retry = () => {
    setGeneration((value) => value + 1)
  }

  const handleMessage = (event: MessageEvent) => {
    if (event.data === "browserbase-disconnected") setDisconnected(true)
  }

  onMount(() => {
    window.addEventListener("message", handleMessage)
    const interval = window.setInterval(refreshTabs, 1_000)
    onCleanup(() => window.clearInterval(interval))
  })
  onCleanup(() => window.removeEventListener("message", handleMessage))

  const viewURL = (value: BrowserSession) => browserViewURL(value.viewUrl)

  return (
    <section
      class="main-surface-shell"
      data-main-surface="browser"
      aria-label="Remote browser"
    >
      <div class="main-surface-header flex min-h-14 items-center gap-3">
        <Monitor size={18} class="shrink-0 text-primary" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <h1 class="text-sm font-medium">Browser</h1>
            <Show when={viewSession() && !disconnected()}>
              <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live
              </span>
            </Show>
          </div>
          <div class="truncate text-xs text-muted-foreground">
            Watch Ditto navigate, or take control at any time.
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="gap-2"
          onClick={retry}
          disabled={session.loading}
        >
          <RefreshCw size={15} class={session.loading ? "animate-spin" : ""} />
          Reconnect
        </Button>
      </div>

      <Show when={tabs().length > 0}>
        <div
          class="flex min-h-10 items-center gap-1 overflow-x-auto border-b bg-muted/20 px-2 py-1"
          aria-label="Browser tabs"
        >
          <For each={tabs()}>
            {(tab) => (
              <button
                type="button"
                class="flex max-w-64 shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted disabled:opacity-60"
                classList={{
                  "bg-background text-foreground shadow-sm":
                    tab.id === selectedTabID(),
                  "text-muted-foreground": tab.id !== selectedTabID(),
                }}
                disabled={switchingTab()}
                onClick={() => switchToTab(tab.id)}
                title={tab.url}
              >
                <span class="truncate">
                  {tab.title || new URL(tab.url).host}
                </span>
                <Show when={tab.id === selectedTabID()}>
                  <ExternalLink size={12} class="shrink-0" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={disconnected()}>
        <div class="flex items-center justify-between gap-3 border-b bg-destructive/5 px-4 py-2 text-sm">
          <span>
            The live view disconnected. The browser session is still saved.
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            Reconnect
          </Button>
        </div>
      </Show>

      <Show when={session.error}>
        <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Monitor size={28} class="text-muted-foreground" />
          <div>
            <div class="font-medium">Couldn’t open the remote browser</div>
            <div class="mt-1 text-sm text-muted-foreground">
              Your saved session is safe. Try reconnecting.
            </div>
          </div>
          <Button onClick={retry}>Try again</Button>
        </div>
      </Show>

      <Show when={viewSession()} keyed>
        {(value) => (
          <iframe
            class="min-h-0 flex-1 border-0 bg-black"
            src={viewURL(value)}
            title="Remote browser control"
            allow="autoplay; clipboard-read; clipboard-write; fullscreen"
          />
        )}
      </Show>

      <div class="flex items-center gap-2 border-t bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        <KeyRound size={14} class="shrink-0" />
        Sign-ins stay inside your isolated browser profile, even when you leave
        this view.
      </div>
    </section>
  )
}
