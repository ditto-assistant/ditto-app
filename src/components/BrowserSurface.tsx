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
  Check,
  Clipboard,
  ClipboardPaste,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  X,
} from "lucide-solid"
import {
  activateBrowserTab,
  type BrowserSession,
  type BrowserSessionScope,
  type BrowserTab,
  browserViewURL,
  closedTabSwitchTabs,
  createBrowserSession,
  isDesktopBrowserSession,
  listBrowserTabs,
  suspendBrowserSession,
  transferBrowserClipboard,
} from "@/api/browserSessions"
import { FLAG_LOCAL_COMPUTERS, FLAG_MOBILE_CLOUD_BROWSER } from "@/api/features"
import { MobileCloudBrowser } from "@/components/MobileCloudBrowser"
import { ComputerHeaderPicker } from "@/components/computers/ComputerHeaderPicker"
import {
  LocalComputerLiveView,
  type LocalStreamState,
} from "@/components/computers/LocalComputerLiveView"
import { Button } from "@/components/ui/button"
import { useFeature } from "@/hooks/useFeatures"
import { isDesktopApp } from "@/lib/platform"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import {
  browserMinimized,
  browserOpen,
  clearRequestedBrowserSession,
  closeBrowser,
  consumeRequestedBrowserSessionFresh,
  requestedBrowserSession,
  requestedLocalComputer,
  setBrowserMinimized,
} from "@/hooks/useHomeScreen"
import { softKeyboardOpen } from "@/lib/chat/jumpLatestPress"
import { toast } from "@/lib/toast"
import { registerComposerOccluder } from "@/lib/liveDockObstacles"
import { hasErrorStatus } from "@/types/errors"
import type { JSX } from "@solidjs/web"

// A floating window earns its separation from the page with elevation, not a
// frame: one hairline ring plus a soft drop, both mixed from the theme's own
// ink so light and dark stay consistent.
const WINDOW_SHADOW =
  "0 12px 32px -8px color-mix(in oklch, var(--foreground) 18%, transparent)," +
  " 0 2px 8px -2px color-mix(in oklch, var(--foreground) 10%, transparent)"

export default function BrowserSurface() {
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const mobileCloudBrowserEnabled = useFeature(FLAG_MOBILE_CLOUD_BROWSER)
  const [liveViewFrame, setLiveViewFrame] = createSignal<HTMLIFrameElement>()
  let refreshingTabs = false
  // A plain flag, not only the signal: a signal write is not visible to a
  // read until the next flush, so a second click in the same tick (seen on
  // prod as two activate requests in one millisecond) got past the guard.
  let tabSwitchInFlight = false
  let disposed = false
  let sessionRequestSeq = 0
  let tabsUnavailableForSeq = -1
  let expiredReconnects = 0
  const [generation, setGeneration] = createSignal(1)
  const [disconnected, setDisconnected] = createSignal(false)
  const [streamState, setStreamState] = createSignal<
    | "idle"
    | "connecting"
    | "connected"
    | "reconnecting"
    | "recovering"
    | "disconnected"
  >("idle")
  const [connectionError, setConnectionError] = createSignal(false)
  const [isCompactViewport, setIsCompactViewport] = createSignal(
    typeof window !== "undefined" && window.innerWidth < 768
  )
  // Latch compact shell mode and mobile flag while a live viewSession is
  // mounted so resizing across 768px or a background flag refresh never
  // unmounts the iframe or replays a single-use view ticket.
  const [sessionCompactViewport, setSessionCompactViewport] = createSignal(
    typeof window !== "undefined" && window.innerWidth < 768
  )
  const [sessionMobileCloudBrowser, setSessionMobileCloudBrowser] =
    createSignal(untrack(mobileCloudBrowserEnabled))
  const [isKeyboardOpen, setIsKeyboardOpen] = createSignal(
    typeof document !== "undefined" && softKeyboardOpen()
  )
  const [viewSession, setViewSession] = createSignal<BrowserSession>()
  createEffect(
    () => ({ enabled: mobileCloudBrowserEnabled(), active: !!viewSession() }),
    ({ enabled, active }) => {
      if (!active) {
        setSessionMobileCloudBrowser(enabled)
      }
    }
  )
  const [tabs, setTabs] = createSignal<BrowserTab[]>([])
  const [selectedTabID, setSelectedTabID] = createSignal("")
  const [knownTabIDs, setKnownTabIDs] = createSignal(new Set<string>())
  const [switchingTab, setSwitchingTab] = createSignal(false)
  const [localMinimized, setLocalMinimized] = createSignal(false)
  const minimized = () =>
    typeof browserMinimized === "function"
      ? browserMinimized()
      : localMinimized()
  const setMinimized = (next: boolean | ((prev: boolean) => boolean)) => {
    const value = typeof next === "function" ? next(minimized()) : next
    if (typeof setBrowserMinimized === "function") {
      setBrowserMinimized(value)
    } else {
      setLocalMinimized(value)
    }
  }
  // Open, the window sits over the composer and its live button.
  registerComposerOccluder(() => !minimized())
  const [maximized, setMaximized] = createSignal(false)
  const [handingBack, setHandingBack] = createSignal(false)
  const [mobileZoom, setMobileZoom] = createSignal(1)
  const [mobilePanMode, setMobilePanMode] = createSignal(false)
  const [position, setPosition] = createSignal<{ x: number; y: number }>()
  const [localStreamState, setLocalStreamState] =
    createSignal<LocalStreamState>("connecting")
  // Keep an already-requested local view rendered even if `local_computers`
  // turns off mid-session; new local-view requests are gated at their entry
  // points instead.
  const localComputer = () => requestedLocalComputer?.()
  const activeComputerSessionID = () => {
    const req = requestedBrowserSession?.()
    if (req) return isDesktopBrowserSession(req) ? req.id : undefined
    const current = viewSession()
    if (current && isDesktopBrowserSession(current)) return current.id
    return undefined
  }
  const sessionScope = (): Omit<BrowserSessionScope, "url"> | undefined => {
    const computerSessionId = activeComputerSessionID()
    return computerSessionId ? { computerSessionId } : undefined
  }
  const isDesktop = () => {
    const req = requestedBrowserSession?.()
    if (req) return isDesktopBrowserSession(req)
    return isDesktopBrowserSession(viewSession())
  }
  const mobileCloudMode = () =>
    sessionMobileCloudBrowser() &&
    sessionCompactViewport() &&
    !localComputer() &&
    (!viewSession() || isDesktop())
  const session = createMemo(() => {
    const gen = generation()
    const seq = ++sessionRequestSeq
    // Never fall through to provisioning a cloud browser session when a local
    // Mac view was requested, even if the feature flag is off or turned off.
    if (browserOpen?.() === false || localComputer()) {
      return Promise.resolve({
        seq,
        value: undefined,
        failed: false,
        closed: true,
      })
    }
    const req = requestedBrowserSession?.()
    const computerSessionId =
      req && isDesktopBrowserSession(req) ? req.id : undefined
    // When a live tool call just minted a fresh desktop viewUrl ticket, attach
    // the floating stream immediately instead of paying an extra round-trip to
    // POST /api/v5/browser/sessions. Manual opens from history and retries
    // still request a fresh ticket from the backend.
    if (
      gen === 1 &&
      req &&
      isDesktopBrowserSession(req) &&
      req.viewUrl &&
      consumeRequestedBrowserSessionFresh?.() === true
    ) {
      return Promise.resolve({
        seq,
        value: req,
        failed: false,
        closed: false,
      })
    }
    // Resolve failures as data so transport errors remain inside this window.
    return (
      computerSessionId
        ? createBrowserSession({ computerSessionId })
        : createBrowserSession()
    ).then(
      (value) => ({ seq, value, failed: false, closed: false }),
      () => ({ seq, value: undefined, failed: true, closed: false })
    )
  })

  createEffect(session, (result) => {
    if (disposed || result.seq !== sessionRequestSeq) return
    if (result.closed) {
      tabsUnavailableForSeq = -1
      setViewSession(undefined)
      setTabs([])
      setSelectedTabID("")
      setKnownTabIDs(new Set<string>())
      setDisconnected(false)
      setStreamState("idle")
      setConnectionError(false)
      return
    }
    setConnectionError(result.failed)
    if (result.value) {
      tabsUnavailableForSeq = -1
      setViewSession(result.value)
      setDisconnected(false)
      setStreamState("idle")
    }
  })

  // A first boot takes tens of seconds and the live view is black until noVNC
  // connects, so say what is happening rather than showing an empty window.
  const startingComputer = () =>
    !minimized() &&
    !localComputer() &&
    browserOpen?.() !== false &&
    !viewSession() &&
    !connectionError()
  const [startingSeconds, setStartingSeconds] = createSignal(0)
  createEffect(startingComputer, (starting) => {
    if (!starting) return
    const startedAt = Date.now()
    setStartingSeconds(0)
    const timer = setInterval(() => {
      setStartingSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => clearInterval(timer)
  })
  // noVNC reports "connected" itself. If a view never reports (an older page),
  // stop covering it shortly after the frame loads.
  const [viewFrameStalled, setViewFrameStalled] = createSignal(false)
  let viewFrameStallTimer: ReturnType<typeof setTimeout> | undefined
  const armViewFrameFallback = () => {
    clearTimeout(viewFrameStallTimer)
    viewFrameStallTimer = setTimeout(() => setViewFrameStalled(true), 20_000)
  }
  createEffect(viewSession, (current) => {
    setViewFrameStalled(false)
    setMobileZoom(1)
    setMobilePanMode(false)
    if (!current) {
      setSessionCompactViewport(untrack(isCompactViewport))
      setSessionMobileCloudBrowser(untrack(mobileCloudBrowserEnabled))
    }
    return () => clearTimeout(viewFrameStallTimer)
  })
  const connectingDesktop = () =>
    !minimized() &&
    isDesktop() &&
    !!viewSession() &&
    !connectionError() &&
    !disconnected() &&
    !viewFrameStalled() &&
    (streamState() === "idle" || streamState() === "connecting")

  const switchToTab = async (tabID: string) => {
    if (!tabID || tabSwitchInFlight) return
    tabSwitchInFlight = true
    const seq = sessionRequestSeq
    setSwitchingTab(true)
    try {
      const scope = sessionScope()
      const value = scope
        ? await activateBrowserTab(tabID, scope)
        : await activateBrowserTab(tabID)
      if (disposed || seq !== sessionRequestSeq) return
      setSelectedTabID(tabID)
      // All tabs on a computer desktop share the same live X11/noVNC display;
      // preserve the exact viewSession object reference so <Show keyed> keeps
      // the live noVNC iframe and WebSocket mounted across tab switches.
      setViewSession((prev) =>
        prev &&
        isDesktopBrowserSession(prev) &&
        isDesktopBrowserSession(value) &&
        prev.id === value.id
          ? prev
          : value
      )
      setDisconnected(false)
      setConnectionError(false)
      setStreamState((prev) => (prev === "disconnected" ? "idle" : prev))
    } catch (error) {
      if (disposed || seq !== sessionRequestSeq) return
      const current = closedTabSwitchTabs(error)
      if (current) {
        // The tab closed after the last poll (an OAuth popup, say). The live
        // view is fine: redraw the tab strip from the list the backend sent.
        setTabs(current)
        setKnownTabIDs(new Set(current.map((tab) => tab.id)))
        const active = current.find((tab) => tab.active) ?? current[0]
        setSelectedTabID(active?.id ?? "")
        return
      }
      setConnectionError(true)
    } finally {
      tabSwitchInFlight = false
      setSwitchingTab(false)
    }
  }

  const refreshTabs = async () => {
    if (
      !viewSession() ||
      refreshingTabs ||
      handingBack() ||
      disposed ||
      tabsUnavailableForSeq === sessionRequestSeq ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    ) {
      return
    }
    const seq = sessionRequestSeq
    refreshingTabs = true
    try {
      const scope = sessionScope()
      const nextTabs = scope
        ? await listBrowserTabs(scope)
        : await listBrowserTabs()
      if (disposed || seq !== sessionRequestSeq) return
      const previousIDs = knownTabIDs()
      const newTabs = nextTabs.filter((tab) => !previousIDs.has(tab.id))
      const selectedStillExists = nextTabs.some(
        (tab) => tab.id === selectedTabID()
      )
      setTabs(nextTabs)
      setKnownTabIDs(new Set(nextTabs.map((tab) => tab.id)))

      // The first poll establishes the resumed session baseline. On a shared
      // desktop stream the active tab is already visible on X11, so record its
      // ID without forcing an activation call (which would otherwise reload the
      // live stream). Browserbase's list order is not an activation order, so
      // keep selecting its active page explicitly.
      if (previousIDs.size === 0) {
        const activeTab = nextTabs.find((tab) => tab.active) ?? nextTabs[0]
        if (activeTab && activeTab.id !== selectedTabID()) {
          if (isDesktop()) {
            setSelectedTabID(activeTab.id)
          } else {
            await switchToTab(activeTab.id)
          }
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
    } catch (error) {
      // 404 means the remote sandbox/session no longer exists (ErrNoSandbox):
      // stop polling tabs for this session until a reconnect/new session starts.
      // Transient failures must not tear down the active live view.
      if (hasErrorStatus(error, 404) && seq === sessionRequestSeq) {
        tabsUnavailableForSeq = seq
      }
    } finally {
      refreshingTabs = false
    }
  }

  const retry = () => {
    const req = requestedBrowserSession?.()
    const current = viewSession()
    const errorBelongsToView =
      connectionError() && req && current && req.id === current.id
    if (connectionError() && !errorBelongsToView) {
      clearRequestedBrowserSession?.()
    }
    setConnectionError(false)
    setDisconnected(false)
    setStreamState("idle")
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

  const pasteClipboard = async () => {
    const scopeRev = getNotificationScopeRevision()
    // Read on the user's click, then forward directly to the focused remote
    // page. The value is never placed in app state, logs, or chat history.
    // Reading triggers the permission prompt (the browser's, or the desktop
    // app's own dialog), so a failure here means access was refused, not
    // that the remote page lost focus — say which, and how to fix it.
    if (!navigator.clipboard?.readText) {
      // No API at all (insecure or unsupported context): no permission can
      // fix this, so don't tell the user to grant one.
      clipboardNotice("Clipboard isn’t available here", scopeRev, {
        status: "error",
        description:
          "This window can’t read your clipboard. Type the text in the remote page instead.",
      })
      return
    }
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch (error) {
      // Chromium also rejects with NotAllowedError when this window lost
      // focus. That is not a refusal, so don't send the user to settings.
      const focusLost =
        error instanceof DOMException &&
        /document is not focused/i.test(error.message)
      // The read runs in the local shell (Ditto Desktop's Electron window or
      // a browser tab), whatever kind of remote session is open, so pick the
      // permission guidance from the local shell.
      clipboardNotice(
        focusLost ? "Couldn’t read your clipboard" : "Clipboard access needed",
        scopeRev,
        {
          status: "error",
          description: focusLost
            ? "Click in the Ditto window, then press Paste again."
            : isDesktopApp()
              ? "Choose Allow when Ditto asks to read your clipboard, then press Paste again."
              : "Allow clipboard access for this site in your browser settings, then press Paste again.",
        }
      )
      return
    }
    try {
      if (!text) {
        clipboardNotice("Clipboard is empty", scopeRev)
        return
      }
      // The toolbar takes focus away from the cross-origin view. Restore it
      // before inserting so the remote page's focused field receives the text.
      liveViewFrame()?.focus()
      const scope = sessionScope()
      if (scope) {
        await transferBrowserClipboard("paste", text, scope)
      } else {
        await transferBrowserClipboard("paste", text)
      }
      clipboardNotice(
        isDesktop()
          ? "Pasted into remote computer"
          : "Pasted into remote browser",
        scopeRev,
        {
          status: "success",
        }
      )
    } catch {
      clipboardNotice("Couldn’t paste", scopeRev, {
        status: "error",
        description: "Click a text field on the remote page, then try again.",
      })
    }
  }

  const copySelection = async () => {
    const scopeRev = getNotificationScopeRevision()
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard access unavailable")
      const scope = sessionScope()
      const { text } = scope
        ? await transferBrowserClipboard("copy", "", scope)
        : await transferBrowserClipboard("copy")
      if (!text) {
        clipboardNotice("No text selected", scopeRev, {
          description: "Select text in the remote browser, then copy again.",
        })
        return
      }
      await navigator.clipboard.writeText(text)
      liveViewFrame()?.focus()
      clipboardNotice(
        isDesktop()
          ? "Copied from remote computer"
          : "Copied from remote browser",
        scopeRev,
        {
          status: "success",
        }
      )
    } catch {
      clipboardNotice("Couldn’t copy", scopeRev, {
        status: "error",
        description: "Check clipboard permission.",
      })
    }
  }

  const handBackToDitto = async () => {
    if (handingBack()) return
    setHandingBack(true)
    const scopeRev = getNotificationScopeRevision()
    try {
      await suspendBrowserSession(sessionScope())
      clipboardNotice("Session saved — Ditto can continue", scopeRev, {
        status: "success",
      })
    } catch {
      clipboardNotice("Couldn’t save browser session", scopeRev, {
        status: "error",
        description:
          "Control returned to Ditto, but recent page state may not have been saved.",
      })
    } finally {
      setHandingBack(false)
      closeBrowser()
    }
  }

  const parseDesktopStateMessage = (
    data: unknown
  ):
    | "connecting"
    | "connected"
    | "reconnecting"
    | "recovering"
    | "disconnected"
    | "expired"
    | null => {
    if (
      data === "browserbase-disconnected" ||
      data === "ditto-desktop-disconnected"
    ) {
      return "disconnected"
    }
    if (
      data &&
      typeof data === "object" &&
      (data as { type?: unknown }).type === "ditto-desktop-state"
    ) {
      const state = (data as { state?: unknown }).state
      if (
        state === "connecting" ||
        state === "connected" ||
        state === "reconnecting" ||
        state === "recovering" ||
        state === "disconnected" ||
        state === "expired"
      ) {
        return state
      }
    }
    return null
  }

  const handleMessage = (event: MessageEvent) => {
    const frame = liveViewFrame()
    const current = viewSession()
    if (!frame || !current || event.source !== frame.contentWindow) return
    const allowedOrigins = new Set<string>(["https://www.browserbase.com"])
    try {
      allowedOrigins.add(
        new URL(viewURL(current), window.location.origin).origin
      )
    } catch {
      return
    }
    if (!allowedOrigins.has(event.origin)) return
    if (
      event.data &&
      typeof event.data === "object" &&
      (event.data as { type?: unknown }).type === "ditto-desktop-zoom"
    ) {
      const payload = event.data as { scale?: unknown; panMode?: unknown }
      if (typeof payload.scale === "number" && Number.isFinite(payload.scale)) {
        setMobileZoom(Math.min(3, Math.max(1, payload.scale)))
      }
      if (typeof payload.panMode === "boolean") {
        setMobilePanMode(payload.panMode)
      }
      return
    }
    const state = parseDesktopStateMessage(event.data)
    if (!state) return
    if (state === "expired") {
      // The single-use view ticket was already spent (a window restored or
      // remounted after its ticket was used or timed out). Mint a fresh one
      // instead of leaving a dead frame; give up after two tries.
      if (expiredReconnects < 2) {
        expiredReconnects += 1
        setDisconnected(false)
        setConnectionError(false)
        setStreamState("reconnecting")
        setGeneration((value) => value + 1)
      } else {
        setStreamState("disconnected")
        setDisconnected(true)
      }
      return
    }
    if (state === "connected") expiredReconnects = 0
    const prevState = streamState()
    const effectiveState =
      state === "connecting" &&
      (disconnected() ||
        prevState === "disconnected" ||
        prevState === "reconnecting" ||
        prevState === "recovering")
        ? "reconnecting"
        : state
    setStreamState(effectiveState)
    if (effectiveState === "disconnected") {
      setDisconnected(true)
    } else if (effectiveState === "connected") {
      setDisconnected(false)
      setConnectionError(false)
    } else {
      setDisconnected(false)
    }
  }

  onSettled(() => {
    window.addEventListener("message", handleMessage)
    const syncViewport = () => {
      const compact = window.innerWidth < 768
      setIsCompactViewport(compact)
      if (!untrack(viewSession)) {
        setSessionCompactViewport(compact)
      }
    }
    syncViewport()
    window.addEventListener("resize", syncViewport)
    const syncKeyboard = () => setIsKeyboardOpen(softKeyboardOpen())
    syncKeyboard()
    const observer =
      typeof MutationObserver !== "undefined" && document.body
        ? new MutationObserver(syncKeyboard)
        : undefined
    observer?.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    })
    const interval = window.setInterval(refreshTabs, 3_000)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("resize", syncViewport)
      observer?.disconnect()
    }
  })
  onCleanup(() => {
    disposed = true
    window.removeEventListener("message", handleMessage)
  })

  // Pin the mobile query flag per mounted viewSession via untrack so crossing
  // the compact viewport breakpoint or toggling the flag mid-session does not
  // mutate iframe src and replay a single-use view ticket.
  const viewURL = (value: BrowserSession) =>
    browserViewURL(value.viewUrl, {
      mobile: untrack(
        () => sessionMobileCloudBrowser() && sessionCompactViewport()
      ),
    })

  // Desktop sessions serve Ditto's embedded noVNC viewer directly from the
  // Ditto API origin (unlike Browserbase sessions), so the viewURL origin is
  // the iframe's actual document origin for postMessage controls.
  const postDesktopControl = (payload: Record<string, unknown>) => {
    const frame = liveViewFrame()
    const current = viewSession()
    if (!frame?.contentWindow || !current) return
    let targetOrigin = window.location.origin
    try {
      targetOrigin = new URL(viewURL(current), window.location.origin).origin
    } catch {
      // Fall back to current origin for relative test URLs.
    }
    frame.contentWindow.postMessage(
      { type: "ditto-desktop-control", ...payload },
      targetOrigin
    )
  }

  const setZoomLevel = (nextScale: number) => {
    const clamped = Math.round(Math.min(3, Math.max(1, nextScale)) * 100) / 100
    setMobileZoom(clamped)
    if (clamped <= 1.01) setMobilePanMode(false)
    postDesktopControl({ action: "set-zoom", scale: clamped })
  }

  const resetZoomLevel = () => {
    setMobileZoom(1)
    setMobilePanMode(false)
    postDesktopControl({ action: "reset-zoom" })
  }

  const togglePanMode = () => {
    if (mobileZoom() <= 1.01) return
    const next = !mobilePanMode()
    setMobilePanMode(next)
    postDesktopControl({ action: "set-pan-mode", enabled: next })
  }

  const iframeAllow = () => {
    const origins = new Set<string>(["https://www.browserbase.com"])
    try {
      const apiOrigin = new URL(browserViewURL("/"), window.location.origin)
        .origin
      if (apiOrigin) origins.add(apiOrigin)
    } catch {
      // Ignore relative paths in non-browser tests.
    }
    const allowOrigins = [...origins].join(" ")
    return `autoplay; clipboard-read ${allowOrigins}; clipboard-write ${allowOrigins}; fullscreen`
  }

  const activeEgress = () =>
    viewSession() ? viewSession()?.egress : requestedBrowserSession?.()?.egress

  // A desktop session streams the whole Chrome window, which already carries
  // its own tab strip, so a second strip of ours would only duplicate it. A
  // Browserbase session streams just the page, so there ours is the only one.
  const showTabStrip = () =>
    !minimized() && !localComputer() && !isDesktop() && tabs().length > 1

  const desktopHeaderLabel = () => {
    // With several desktop tabs Chrome's own strip names the page, and a tab
    // the user clicks there never reaches our selection, so any title we
    // showed (open or minimized) could name the wrong one.
    if (isDesktop() && tabs().length > 1) return ""
    const tab = tabs().find((candidate) => candidate.id === selectedTabID())
    const page = viewSession()?.page
    return tab?.title || tab?.url || page?.title || page?.url || ""
  }

  // Only shown while the page itself is hidden, so a collapsed window still
  // says which page it is holding.
  const pageLabel = () => {
    const local = localComputer()
    if (local) return local.computerName || "Local Mac"
    return isDesktop()
      ? desktopHeaderLabel()
        ? `Live computer · ${desktopHeaderLabel()}`
        : "Live computer"
      : desktopHeaderLabel() || "Browser"
  }

  const desktopStatusDotClass = () => {
    if (localComputer()) {
      const s = localStreamState()
      if (s === "permissions_needed" || s === "offline" || s === "error") {
        return "size-2 shrink-0 rounded-full bg-destructive"
      }
      if (s === "connecting" || s === "stopped") {
        return "size-2 shrink-0 rounded-full bg-amber-500 animate-pulse"
      }
      return "size-2 shrink-0 rounded-full bg-emerald-500"
    }
    if (disconnected() || connectionError()) {
      return "size-2 shrink-0 rounded-full bg-destructive"
    }
    if (
      streamState() === "connecting" ||
      streamState() === "reconnecting" ||
      streamState() === "recovering"
    ) {
      return "size-2 shrink-0 rounded-full bg-amber-500 animate-pulse"
    }
    return "size-2 shrink-0 rounded-full bg-emerald-500"
  }

  const windowStyle = (): JSX.CSSProperties => {
    const shadow = { "box-shadow": WINDOW_SHADOW }
    if (mobileCloudMode() && !minimized()) {
      return {
        inset: "0",
        width: "auto",
        height: "auto",
        "padding-top": "env(safe-area-inset-top, 0px)",
        "padding-bottom": "env(safe-area-inset-bottom, 0px)",
      }
    }
    // Minimized wins: maximizing and then minimizing used to leave a full-bleed
    // empty shell, because the maximized inset ignored the collapse.
    if (maximized() && !minimized()) {
      return { ...shadow, inset: "1rem", width: "auto", height: "auto" }
    }
    const current = mobileCloudMode() ? undefined : position()
    const dockTop =
      !current && (isKeyboardOpen() || (minimized() && isCompactViewport()))
    return {
      ...shadow,
      left: current ? `${current.x}px` : undefined,
      top: current
        ? `${current.y}px`
        : dockTop
          ? "calc(env(safe-area-inset-top, 0px) + 3.5rem)"
          : undefined,
      right: current ? undefined : dockTop ? "1rem" : "1.5rem",
      bottom: current || dockTop ? undefined : "1.5rem",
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
      target.closest('[role="tablist"]') ||
      target.closest("[data-computer-picker]")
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
        "fixed z-[90] flex min-h-9 min-w-56 flex-col overflow-hidden bg-background",
        mobileCloudMode() && !minimized()
          ? "rounded-none ring-0"
          : "rounded-xl ring-1 ring-foreground/10",
        { resize: !mobileCloudMode() && !maximized() && !minimized() },
      ]}
      style={windowStyle()}
      data-main-surface="browser"
      aria-label="Remote browser"
    >
      <Show
        when={!mobileCloudMode()}
        fallback={
          <>
            <Show when={minimized()}>
              <div class="flex h-9 shrink-0 select-none items-center gap-1 pl-2 pr-1">
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => setMinimized(false)}
                >
                  <span class={desktopStatusDotClass()} aria-hidden="true" />
                  <span class="truncate text-xs text-muted-foreground">
                    {pageLabel()}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground"
                  aria-label="Restore browser"
                  onClick={() => setMinimized(false)}
                >
                  <Maximize2 size={14} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground"
                  aria-label="Close browser"
                  onClick={closeBrowser}
                >
                  <X size={15} />
                </Button>
              </div>
            </Show>
            <div
              class="min-h-0 flex-1 flex-col"
              style={{ display: minimized() ? "none" : "flex" }}
            >
              <MobileCloudBrowser
                session={viewSession}
                sessionScope={sessionScope}
                tabs={tabs}
                selectedTabID={selectedTabID}
                switchingTab={switchingTab}
                onSwitchTab={(tabID) => switchToTab(tabID)}
                statusDotClass={desktopStatusDotClass}
                egress={activeEgress}
                streamState={streamState}
                disconnected={disconnected}
                connectionError={connectionError}
                startingComputer={startingComputer}
                startingSeconds={startingSeconds}
                handingBack={handingBack}
                zoom={mobileZoom}
                panMode={mobilePanMode}
                onSetZoom={setZoomLevel}
                onResetZoom={resetZoomLevel}
                onTogglePanMode={togglePanMode}
                onPaste={() => void pasteClipboard()}
                onCopy={() => void copySelection()}
                onHandBack={() => void handBackToDitto()}
                onRetry={retry}
                onMinimize={() => setMinimized(true)}
                onClose={closeBrowser}
                streamSlot={
                  <Show when={viewSession()} keyed>
                    {(value) => (
                      <div
                        id="remote-browser-panel"
                        class="relative h-full w-full"
                        role="tabpanel"
                      >
                        <iframe
                          ref={setLiveViewFrame}
                          class="h-full w-full border-0 bg-black"
                          src={viewURL(value)}
                          title="Remote computer desktop"
                          allow={iframeAllow()}
                          onLoad={armViewFrameFallback}
                        />
                        <Show when={connectingDesktop()}>
                          <div
                            class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 text-center text-white"
                            role="status"
                            aria-live="polite"
                          >
                            <Loader2
                              size={24}
                              class="animate-spin opacity-80"
                            />
                            <div class="text-sm">
                              Connecting to the desktop...
                            </div>
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>
                }
              />
            </div>
          </>
        }
      >
        {/* One rail carries the window: drag anywhere, tabs when there is a
            choice to make, controls on the right. It has to stay visible because
            the live view is a cross-origin iframe, so the page never sees a hover
            over it. */}
        <div
          class="flex h-9 shrink-0 cursor-move select-none items-center gap-1 pl-2 pr-1"
          onPointerDown={startDrag}
        >
          <Show
            when={showTabStrip()}
            fallback={
              <div class="flex min-w-0 flex-1 items-center gap-2">
                <Show
                  when={minimized()}
                  fallback={
                    <Show
                      when={isDesktop()}
                      fallback={
                        <Show
                          when={localComputersEnabled()}
                          fallback={
                            <Show when={localComputer()}>
                              {(req) => (
                                <>
                                  <span
                                    class={desktopStatusDotClass()}
                                    aria-hidden="true"
                                  />
                                  <span class="truncate text-xs font-medium text-foreground/90">
                                    {req().computerName || "Local Mac"}
                                  </span>
                                </>
                              )}
                            </Show>
                          }
                        >
                          <ComputerHeaderPicker
                            streamStatusDotClass={desktopStatusDotClass()}
                          />
                        </Show>
                      }
                    >
                      <Show
                        when={localComputersEnabled()}
                        fallback={
                          <>
                            <span
                              class={desktopStatusDotClass()}
                              aria-hidden="true"
                            />
                            <span class="truncate text-xs font-medium text-foreground/90">
                              Live computer
                            </span>
                          </>
                        }
                      >
                        <ComputerHeaderPicker
                          streamStatusDotClass={desktopStatusDotClass()}
                        />
                      </Show>
                      <Show when={activeEgress()?.mode === "desktop"}>
                        <span
                          class="shrink-0 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
                          data-testid="browser-egress-badge"
                          title="Web traffic is routing through your Ditto Desktop network"
                        >
                          Via Desktop
                        </span>
                      </Show>
                      <Show
                        when={
                          activeEgress()?.mode === "cloud" &&
                          activeEgress()?.fallback
                        }
                      >
                        <span
                          class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          data-testid="browser-egress-badge"
                          title="Ditto Desktop disconnected; using standard cloud egress"
                        >
                          Cloud egress
                        </span>
                      </Show>
                      <Show when={desktopHeaderLabel()}>
                        <span class="truncate text-xs text-muted-foreground">
                          {desktopHeaderLabel()}
                        </span>
                      </Show>
                    </Show>
                  }
                >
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
                    aria-selected={
                      tab.id === selectedTabID() ? "true" : "false"
                    }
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
            <Show
              when={
                !minimized() && !localComputer() && viewSession() && isDesktop()
              }
            >
              <Button
                variant="ghost"
                size="sm"
                class="h-7 gap-1 px-2 text-xs text-current"
                aria-label={
                  handingBack()
                    ? "Saving session and handing control back to Ditto"
                    : "Save session and hand control back to Ditto"
                }
                aria-busy={handingBack() ? "true" : undefined}
                title={
                  handingBack()
                    ? "Saving session…"
                    : "Save session and hand control back to Ditto"
                }
                disabled={handingBack()}
                onClick={handBackToDitto}
              >
                <Show when={handingBack()} fallback={<Check size={14} />}>
                  <Loader2 size={14} class="animate-spin" />
                </Show>
                {handingBack() ? "Saving…" : "Hand back"}
              </Button>
            </Show>
            <Show when={!minimized() && !localComputer() && viewSession()}>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 gap-1 px-2 text-xs text-current"
                aria-label="Paste from clipboard into remote browser"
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

        <Show when={localComputer()} keyed>
          {(req) => (
            <div
              id="local-computer-panel"
              class="relative min-h-0 flex-1"
              style={{ display: minimized() ? "none" : undefined }}
              role="region"
              aria-label={`${req.computerName || "Local Mac"} live view`}
            >
              <LocalComputerLiveView
                computerId={req.computerId}
                computerName={req.computerName}
                focusTarget={req.focusTarget}
                minimized={minimized()}
                onStateChange={({ streamState: next }) =>
                  setLocalStreamState(next)
                }
              />
            </div>
          )}
        </Show>

        <Show
          when={
            !minimized() &&
            !localComputer() &&
            (streamState() === "recovering" || streamState() === "reconnecting")
          }
        >
          <div
            class="flex shrink-0 items-center gap-2 bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
            role="status"
          >
            <Loader2 size={13} class="shrink-0 animate-spin" />
            <span>
              {streamState() === "recovering"
                ? "Switching to a healthy computer… Your session is safe."
                : "Reconnecting to live computer… Your session is safe."}
            </span>
          </div>
        </Show>

        <Show when={!minimized() && !localComputer() && disconnected()}>
          <div class="flex shrink-0 items-center justify-between gap-3 bg-destructive/5 px-3 py-1.5 text-xs">
            <span>The live view disconnected. Your session is saved.</span>
            <Button variant="outline" size="sm" class="h-7" onClick={retry}>
              Reconnect
            </Button>
          </div>
        </Show>

        <Show when={!minimized() && !localComputer() && connectionError()}>
          <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <Monitor size={28} class="text-muted-foreground" />
            <div>
              <div class="font-medium">
                {isDesktop()
                  ? "Couldn’t open the remote computer"
                  : "Couldn’t open the remote browser"}
              </div>
              <div class="mt-1 text-sm text-muted-foreground">
                Your saved session is safe. Try reconnecting.
              </div>
            </div>
            <Button onClick={retry}>Try again</Button>
          </div>
        </Show>

        <Show when={startingComputer()}>
          <div
            class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
            role="status"
            aria-live="polite"
          >
            <Loader2 size={28} class="animate-spin text-muted-foreground" />
            <div>
              <div class="font-medium">
                {isDesktop()
                  ? "Starting your computer…"
                  : "Opening the browser…"}
              </div>
              <div class="mt-1 text-sm text-muted-foreground tabular-nums">
                {startingSeconds()}s · a fresh computer can take up to a minute
              </div>
            </div>
          </div>
        </Show>

        <Show when={!localComputer() ? viewSession() : undefined} keyed>
          {(value) => (
            <div
              id="remote-browser-panel"
              class="relative min-h-0 flex-1"
              style={{ display: minimized() ? "none" : undefined }}
              role="tabpanel"
              aria-labelledby={
                showTabStrip() && selectedTabID()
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
                title={
                  isDesktop()
                    ? "Remote computer desktop"
                    : "Remote browser control"
                }
                allow={iframeAllow()}
                onLoad={armViewFrameFallback}
              />
              <Show when={connectingDesktop()}>
                <div
                  class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 text-center text-white"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 size={24} class="animate-spin opacity-80" />
                  <div class="text-sm">Connecting to the desktop…</div>
                </div>
              </Show>
            </div>
          )}
        </Show>
      </Show>
    </section>
  )
}
