import {
  createEffect,
  createResource,
  createSignal,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import {
  ExternalLink,
  KeyRound,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  RefreshCw,
  X,
} from "lucide-solid"
import {
  activateBrowserTab,
  type BrowserSession,
  type BrowserTab,
  browserViewURL,
  createBrowserSession,
  listBrowserTabs,
} from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { closeBrowser } from "@/hooks/useHomeScreen"

export default function BrowserSurface() {
  let refreshingTabs = false
  let disposed = false
  const [generation, setGeneration] = createSignal(1)
  const [disconnected, setDisconnected] = createSignal(false)
  const [connectionError, setConnectionError] = createSignal(false)
  const [viewSession, setViewSession] = createSignal<BrowserSession>()
  const [tabs, setTabs] = createSignal<BrowserTab[]>([])
  const [selectedTabID, setSelectedTabID] = createSignal("")
  const [knownTabIDs, setKnownTabIDs] = createSignal(new Set<string>())
  const [switchingTab, setSwitchingTab] = createSignal(false)
  const [minimized, setMinimized] = createSignal(false)
  const [maximized, setMaximized] = createSignal(false)
  const [position, setPosition] = createSignal<{ x: number; y: number }>()
  const [session] = createResource(generation, async () => {
    setConnectionError(false)
    try {
      return await createBrowserSession()
    } catch {
      // A rejected resource read throws into the enclosing chat boundary.
      // Keep transport failures local and preserve any previously loaded view.
      if (!disposed) setConnectionError(true)
      return undefined
    }
  })

  createEffect(() => {
    const value = session()
    if (value && !disposed) {
      setViewSession(value)
      setDisconnected(false)
    }
  })

  const switchToTab = async (tabID: string) => {
    if (!tabID || switchingTab()) return
    setSwitchingTab(true)
    try {
      const value = await activateBrowserTab(tabID)
      if (disposed) return
      setSelectedTabID(tabID)
      setViewSession(value)
      setDisconnected(false)
      setConnectionError(false)
    } catch {
      if (!disposed) setConnectionError(true)
    } finally {
      setSwitchingTab(false)
    }
  }

  const refreshTabs = async () => {
    if (!viewSession() || refreshingTabs || disposed) return
    refreshingTabs = true
    try {
      const nextTabs = await listBrowserTabs()
      if (disposed) return
      const previousIDs = knownTabIDs()
      const newTabs = nextTabs.filter((tab) => !previousIDs.has(tab.id))
      const selectedStillExists = nextTabs.some(
        (tab) => tab.id === selectedTabID()
      )
      setTabs(nextTabs)
      setKnownTabIDs(new Set(nextTabs.map((tab) => tab.id)))

      // The first poll establishes the resumed session baseline. Browserbase's
      // list order is not an activation order, so select its active page rather
      // than treating every restored tab as a newly opened popup.
      if (previousIDs.size === 0) {
        const activeTab = nextTabs.find((tab) => tab.active) ?? nextTabs[0]
        if (activeTab && activeTab.id !== selectedTabID()) {
          await switchToTab(activeTab.id)
        }
        return
      }

      // OAuth providers and other sites commonly open a separate window. Follow
      // the newest page automatically so the user can finish the flow in-place.
      // If every ID changed, this is a replacement session, not a popup. Follow
      // its restored active page rather than the provider's arbitrary list order.
      const replacedSession =
        !selectedStillExists && newTabs.length === nextTabs.length
      const destination = replacedSession
        ? (nextTabs.find((tab) => tab.active) ?? nextTabs[0])
        : (newTabs.at(-1) ??
          (!selectedStillExists
            ? (nextTabs.find((tab) => tab.active) ?? nextTabs[0])
            : undefined))
      if (destination && destination.id !== selectedTabID()) {
        await switchToTab(destination.id)
      }
    } catch {
      // A brief tab-enumeration failure must not tear down the active live view.
    } finally {
      refreshingTabs = false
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
    const interval = window.setInterval(refreshTabs, 3_000)
    onCleanup(() => window.clearInterval(interval))
  })
  onCleanup(() => {
    disposed = true
    window.removeEventListener("message", handleMessage)
  })

  const viewURL = (value: BrowserSession) => browserViewURL(value.viewUrl)

  const windowStyle = (): JSX.CSSProperties => {
    if (maximized()) {
      return { inset: "1rem", width: "auto", height: "auto" }
    }
    const current = position()
    return {
      left: current ? `${current.x}px` : undefined,
      top: current ? `${current.y}px` : undefined,
      right: current ? undefined : "1.5rem",
      bottom: current ? undefined : "1.5rem",
      width: minimized()
        ? "min(24rem, calc(100vw - 2rem))"
        : "min(60rem, calc(100vw - 3rem))",
      height: minimized() ? "3.5rem" : "min(33.75rem, calc(100vh - 6rem))",
    }
  }

  const startDrag: JSX.EventHandlerUnion<HTMLDivElement, PointerEvent> = (
    event
  ) => {
    if (maximized() || (event.target as HTMLElement).closest("button")) return
    const windowElement = event.currentTarget.parentElement
    if (!windowElement) return
    const bounds = windowElement.getBoundingClientRect()
    const offsetX = event.clientX - bounds.left
    const offsetY = event.clientY - bounds.top
    const move = (moveEvent: PointerEvent) => {
      setPosition({
        x: Math.max(
          8,
          Math.min(
            window.innerWidth - bounds.width - 8,
            moveEvent.clientX - offsetX
          )
        ),
        y: Math.max(
          8,
          Math.min(window.innerHeight - 56, moveEvent.clientY - offsetY)
        ),
      })
    }
    const stop = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
  }

  return (
    <section
      class="fixed z-[90] flex min-h-14 min-w-80 flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
      classList={{ resize: !maximized() && !minimized() }}
      style={windowStyle()}
      data-main-surface="browser"
      aria-label="Remote browser"
    >
      <div
        class="flex min-h-14 cursor-move select-none items-center gap-3 border-b px-4"
        onPointerDown={startDrag}
      >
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
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8"
          aria-label={minimized() ? "Restore browser" : "Minimize browser"}
          onClick={() => setMinimized((value) => !value)}
        >
          <Minus size={15} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8"
          aria-label={
            maximized() ? "Restore browser window" : "Maximize browser"
          }
          onClick={() => {
            setMinimized(false)
            setMaximized((value) => !value)
          }}
        >
          <Show when={maximized()} fallback={<Maximize2 size={15} />}>
            <Minimize2 size={15} />
          </Show>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8"
          aria-label="Close browser"
          onClick={closeBrowser}
        >
          <X size={16} />
        </Button>
      </div>

      <Show when={!minimized() && tabs().length > 0}>
        <div
          class="flex min-h-10 items-center gap-1 overflow-x-auto border-b bg-muted/20 px-2 py-1"
          aria-label="Browser tabs"
          role="tablist"
        >
          <For each={tabs()}>
            {(tab) => (
              <button
                type="button"
                id={`browser-tab-${tab.id}`}
                role="tab"
                aria-selected={tab.id === selectedTabID()}
                aria-controls="remote-browser-panel"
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
                <span class="truncate">{tab.title || tab.url}</span>
                <Show when={tab.id === selectedTabID()}>
                  <ExternalLink size={12} class="shrink-0" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show when={!minimized() && disconnected()}>
        <div class="flex items-center justify-between gap-3 border-b bg-destructive/5 px-4 py-2 text-sm">
          <span>
            The live view disconnected. The browser session is still saved.
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            Reconnect
          </Button>
        </div>
      </Show>

      <Show when={!minimized() && connectionError()}>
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
          <div
            id="remote-browser-panel"
            class="min-h-0 flex-1"
            style={{ display: minimized() ? "none" : undefined }}
            role="tabpanel"
            aria-labelledby={
              selectedTabID() ? `browser-tab-${selectedTabID()}` : undefined
            }
          >
            <iframe
              class="h-full w-full border-0 bg-black"
              src={viewURL(value)}
              title="Remote browser control"
              allow="autoplay; clipboard-read; clipboard-write; fullscreen"
            />
          </div>
        )}
      </Show>

      <Show when={!minimized()}>
        <div class="flex items-center gap-2 border-t bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
          <KeyRound size={14} class="shrink-0" />
          Sign-ins stay inside your isolated browser profile, even when you
          leave this view.
        </div>
      </Show>
    </section>
  )
}
