import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  Clipboard,
  ClipboardPaste,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  X,
} from "lucide-solid"
import {
  activateBrowserTab,
  type BrowserSession,
  type BrowserTab,
  browserViewURL,
  createBrowserSession,
  listBrowserTabs,
  transferBrowserClipboard,
} from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { closeBrowser } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { getPlatformInfo, isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
import { registerComposerOccluder } from "@/lib/liveDockObstacles"
import type { JSX } from "@solidjs/web"

// A floating window earns its separation from the page with elevation, not a
// frame: one hairline ring plus a soft drop, both mixed from the theme's own
// ink so light and dark stay consistent.
const WINDOW_SHADOW =
  "0 12px 32px -8px color-mix(in oklch, var(--foreground) 18%, transparent)," +
  " 0 2px 8px -2px color-mix(in oklch, var(--foreground) 10%, transparent)"

export default function BrowserSurface() {
  const t = useT()
  const desktop = isDesktopApp()
  const [liveViewFrame, setLiveViewFrame] = createSignal<HTMLIFrameElement>()
  const [pasteButton, setPasteButton] = createSignal<HTMLButtonElement>()
  const [pastePrompt, setPastePrompt] = createSignal<{
    session: BrowserSession
    scope: number
  }>()
  let restoreRemoteFocus = false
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
  // Open, the window sits over the composer and its live button.
  registerComposerOccluder(() => !minimized())
  const [maximized, setMaximized] = createSignal(false)
  const [position, setPosition] = createSignal<{ x: number; y: number }>()
  const session = createMemo(() => {
    generation()
    // Resolve failures as data so transport errors remain inside this window.
    return createBrowserSession().then(
      (value) => ({ value, failed: false }),
      () => ({ value: undefined, failed: true })
    )
  })

  createEffect(session, (result) => {
    if (disposed) return
    setConnectionError(result.failed)
    if (result.value) {
      setViewSession(result.value)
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
    setConnectionError(false)
    setGeneration((value) => value + 1)
  }

  const clipboardNotice = (
    message: string,
    scope: number,
    options: {
      status?: "info" | "success" | "error"
      description?: string
    } = {}
  ): void => {
    if (disposed || scope !== getNotificationScopeRevision()) return
    const receipt = {
      id: "remote-browser-clipboard",
      description: options.description,
      duration: options.description ? 6000 : 3000,
      retention: "transient" as const,
    }
    if (options.status === "error") toast.error(message, receipt)
    else if (options.status === "success") toast.success(message, receipt)
    else toast.info(message, receipt)
  }

  const pasteIntoBrowser = async (
    readText: () => string | Promise<string>,
    { scope, session } = {
      scope: getNotificationScopeRevision(),
      session: viewSession(),
    }
  ) => {
    try {
      // Forward directly without storing the text in UI state.
      const text = await readText()
      if (disposed || scope !== getNotificationScopeRevision()) return
      if (session !== viewSession() || switchingTab()) {
        clipboardNotice(
          t(msg("Remote browser changed. Try pasting again.")),
          scope
        )
        return
      }
      if (!text) {
        clipboardNotice("Clipboard is empty", scope)
        return
      }
      // The toolbar takes focus away from the cross-origin view. Restore it
      // before inserting so the remote page's focused field receives the text.
      liveViewFrame()?.focus()
      await transferBrowserClipboard("paste", text)
      clipboardNotice("Pasted into remote browser", scope, {
        status: "success",
      })
    } catch {
      clipboardNotice("Couldn’t paste", scope, {
        status: "error",
        description: desktop
          ? t(msg("Focus a field in the remote browser and try again."))
          : "Check clipboard permission and focus a field first.",
      })
    }
  }

  const pasteClipboard = () => {
    if (desktop) {
      // Electron denies programmatic clipboard reads but allows user paste.
      const session = viewSession()
      if (session)
        setPastePrompt({ session, scope: getNotificationScopeRevision() })
      return
    }
    void pasteIntoBrowser(() => {
      if (!navigator.clipboard?.readText)
        throw new Error("Clipboard access unavailable")
      return navigator.clipboard.readText()
    })
  }

  const handleDesktopPaste: JSX.EventHandler<
    HTMLInputElement,
    ClipboardEvent
  > = (event) => {
    event.preventDefault()
    const prompt = pastePrompt()
    setPastePrompt(undefined)
    if (!prompt) return
    restoreRemoteFocus = true
    void pasteIntoBrowser(
      () => event.clipboardData?.getData("text/plain") ?? "",
      prompt
    )
  }

  const copySelection = async () => {
    const scope = getNotificationScopeRevision()
    const session = viewSession()
    const copyIsCurrent = () =>
      !disposed &&
      scope === getNotificationScopeRevision() &&
      session === viewSession() &&
      !switchingTab()
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard access unavailable")
      const { text } = await transferBrowserClipboard("copy")
      if (!copyIsCurrent()) {
        clipboardNotice(
          t(msg("Remote browser changed. Try copying again.")),
          scope
        )
        return
      }
      if (!text) {
        clipboardNotice("No text selected", scope, {
          description: "Select text in the remote browser, then copy again.",
        })
        return
      }
      await navigator.clipboard.writeText(text)
      if (!copyIsCurrent()) return
      liveViewFrame()?.focus()
      clipboardNotice("Copied from remote browser", scope, {
        status: "success",
      })
    } catch {
      if (!copyIsCurrent()) return
      clipboardNotice("Couldn’t copy", scope, {
        status: "error",
        description: "Check clipboard permission.",
      })
    }
  }

  const handleMessage = (event: MessageEvent) => {
    if (event.data === "browserbase-disconnected") setDisconnected(true)
  }

  onSettled(() => {
    window.addEventListener("message", handleMessage)
    const interval = window.setInterval(refreshTabs, 3_000)
    return () => window.clearInterval(interval)
  })
  onCleanup(() => {
    disposed = true
    window.removeEventListener("message", handleMessage)
  })

  const viewURL = (value: BrowserSession) => browserViewURL(value.viewUrl)

  // Only shown while the page itself is hidden, so a collapsed window still
  // says which page it is holding.
  const pageLabel = () => {
    const tab = tabs().find((candidate) => candidate.id === selectedTabID())
    const page = viewSession()?.page
    return tab?.title || tab?.url || page?.title || page?.url || "Browser"
  }

  const windowStyle = (): JSX.CSSProperties => {
    const shadow = { "box-shadow": WINDOW_SHADOW }
    // Minimized wins: maximizing and then minimizing used to leave a full-bleed
    // empty shell, because the maximized inset ignored the collapse.
    if (maximized() && !minimized()) {
      return { ...shadow, inset: "1rem", width: "auto", height: "auto" }
    }
    const current = position()
    return {
      ...shadow,
      left: current ? `${current.x}px` : undefined,
      top: current ? `${current.y}px` : undefined,
      right: current ? undefined : "1.5rem",
      bottom: current ? undefined : "1.5rem",
      width: minimized()
        ? "min(22rem, calc(100vw - 2rem))"
        : "min(60rem, calc(100vw - 3rem))",
      height: minimized() ? "2.25rem" : "min(33.75rem, calc(100vh - 6rem))",
    }
  }

  const startDrag: JSX.EventHandlerUnion<HTMLDivElement, PointerEvent> = (
    event
  ) => {
    const target = event.target as HTMLElement
    // The tab strip lives inside the drag rail now, so dragging its scrollable
    // empty space would move the window instead of scrolling the tabs.
    if (
      maximized() ||
      target.closest("button") ||
      target.closest('[role="tablist"]')
    ) {
      return
    }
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
      class={[
        "fixed z-[90] flex min-h-9 min-w-56 flex-col overflow-hidden rounded-xl bg-background ring-1 ring-foreground/10",
        { resize: !maximized() && !minimized() },
      ]}
      style={windowStyle()}
      data-main-surface="browser"
      aria-label="Remote browser"
    >
      {/* One rail carries the window: drag anywhere, tabs when there is a
          choice to make, controls on the right. It has to stay visible — the
          live view is a cross-origin iframe, so the page never sees a hover
          over it. */}
      <div
        class="flex h-9 shrink-0 cursor-move select-none items-center gap-1 pl-2 pr-1"
        onPointerDown={startDrag}
      >
        <Show
          when={!minimized() && tabs().length > 1}
          fallback={
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <Show when={minimized()}>
                <Monitor size={14} class="shrink-0 text-muted-foreground" />
                <span class="truncate text-xs text-muted-foreground">
                  {pageLabel()}
                </span>
              </Show>
            </div>
          }
        >
          <div
            class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
            aria-label="Browser tabs"
            role="tablist"
          >
            <For each={tabs()}>
              {(tab) => (
                <button
                  type="button"
                  id={`browser-tab-${tab.id}`}
                  role="tab"
                  aria-selected={tab.id === selectedTabID() ? "true" : "false"}
                  aria-controls="remote-browser-panel"
                  class={[
                    "max-w-48 shrink-0 truncate rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-muted disabled:opacity-60 motion-reduce:transition-none",
                    {
                      "bg-muted text-foreground": tab.id === selectedTabID(),
                      "text-muted-foreground": tab.id !== selectedTabID(),
                    },
                  ]}
                  disabled={switchingTab()}
                  onClick={() => switchToTab(tab.id)}
                  title={tab.url}
                >
                  {tab.title || tab.url}
                </button>
              )}
            </For>
          </div>
        </Show>
        <div class="flex shrink-0 items-center text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none">
          <Show when={!minimized() && viewSession()}>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 gap-1 px-2 text-xs text-current"
              ref={setPasteButton}
              aria-label="Paste from clipboard into remote browser"
              aria-haspopup={desktop ? "dialog" : undefined}
              title="Paste from clipboard"
              onClick={pasteClipboard}
            >
              <ClipboardPaste size={14} />
              Paste
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 gap-1 px-2 text-xs text-current"
              aria-label="Copy selected remote browser text"
              title="Copy selected text"
              onClick={copySelection}
            >
              <Clipboard size={14} />
              Copy
            </Button>
          </Show>
          <Button
            variant="ghost"
            size="icon"
            class="size-7 text-current"
            aria-label={minimized() ? "Restore browser" : "Minimize browser"}
            onClick={() => setMinimized((value) => !value)}
          >
            <Minus size={14} />
          </Button>
          <Show when={!minimized()}>
            <Button
              variant="ghost"
              size="icon"
              class="size-7 text-current"
              aria-label={
                maximized() ? "Restore browser window" : "Maximize browser"
              }
              onClick={() => setMaximized((value) => !value)}
            >
              <Show when={maximized()} fallback={<Maximize2 size={14} />}>
                <Minimize2 size={14} />
              </Show>
            </Button>
          </Show>
          <Button
            variant="ghost"
            size="icon"
            class="size-7 text-current"
            aria-label="Close browser"
            onClick={closeBrowser}
          >
            <X size={15} />
          </Button>
        </div>
      </div>

      <Show when={desktop}>
        <Dialog
          open={!!pastePrompt()}
          onOpenChange={(open) => {
            if (!open) setPastePrompt(undefined)
          }}
        >
          <DialogContent
            onCloseAutoFocus={(event) => {
              const focusTarget =
                (restoreRemoteFocus ? untrack(liveViewFrame) : undefined) ??
                untrack(pasteButton)
              restoreRemoteFocus = false
              if (!focusTarget?.isConnected) return
              event.preventDefault()
              focusTarget.focus({ preventScroll: true })
            }}
          >
            <DialogHeader>
              <DialogTitle>{t(msg("Paste into remote browser"))}</DialogTitle>
              <DialogDescription>
                {t(
                  msg(
                    "Press {{shortcut}} to send clipboard text to the remote browser."
                  ),
                  {
                    shortcut: `${getPlatformInfo().modKey}V`,
                  }
                )}
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label={t(msg("Clipboard text"))}
              autocomplete="off"
              spellcheck={false}
              onInput={(event) => {
                event.currentTarget.value = ""
              }}
              onPaste={handleDesktopPaste}
            />
          </DialogContent>
        </Dialog>
      </Show>

      <Show when={!minimized() && disconnected()}>
        <div class="flex shrink-0 items-center justify-between gap-3 bg-destructive/5 px-3 py-1.5 text-xs">
          <span>The live view disconnected. Your session is saved.</span>
          <Button variant="outline" size="sm" class="h-7" onClick={retry}>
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
              tabs().length > 1 && selectedTabID()
                ? `browser-tab-${selectedTabID()}`
                : undefined
            }
          >
            {/* The ticket URL redirects from our API origin to Browserbase's
                www origin. Use the exact origin: Chromium does not grant the
                redirected frame clipboard access with the wildcard here. */}
            <iframe
              ref={setLiveViewFrame}
              class="h-full w-full border-0 bg-black"
              src={viewURL(value)}
              title="Remote browser control"
              allow="autoplay; clipboard-read https://www.browserbase.com; clipboard-write https://www.browserbase.com; fullscreen"
            />
          </div>
        )}
      </Show>
    </section>
  )
}
