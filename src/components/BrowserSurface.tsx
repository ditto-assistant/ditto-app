import { getAPIBaseURL } from "@/firebaseConfig"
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
  ChevronDown,
  Clipboard,
  ClipboardPaste,
  Hand,
  KeyRound,
  Loader2,
  Maximize2,
  Minimize2,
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
  ComputerStrip,
  type ComputerStripTone,
} from "@/components/computers/ComputerStrip"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useComputers } from "@/hooks/useComputers"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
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
  browserUserControl,
  clearRequestedBrowserSession,
  closeBrowser,
  consumeRequestedBrowserSessionFresh,
  requestedBrowserSession,
  requestedLocalComputer,
  requestSettings,
  setBrowserMinimized,
  setBrowserUserControl,
} from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import {
  clampComputerDockWidth,
  COMPUTER_DOCK_MIN_WIDTH,
  COMPUTER_GAP,
  COMPUTER_STRIP_HEIGHT,
  computerDockWidth,
  type ComputerPlacement,
  persistComputerDockWidth,
  placeComputer,
  setComputerDock,
  setComputerDockWidth,
} from "@/lib/computerDock"
import { dockedBrowserOpen, dockedBrowserWidth } from "@/lib/dockedBrowserState"
import { toast } from "@/lib/toast"
import { registerComposerOccluder } from "@/lib/liveDockObstacles"
import { hasErrorStatus } from "@/types/errors"
import type { JSX } from "@solidjs/web"

// Only a view over the page earns elevation; docked, it is part of the page.
const WINDOW_SHADOW =
  "0 12px 32px -8px color-mix(in oklch, var(--foreground) 18%, transparent)," +
  " 0 2px 8px -2px color-mix(in oklch, var(--foreground) 10%, transparent)"

// A dropped live view (a backend rollout draining its sockets, a computer that
// went to sleep and needs waking, a network blip) recovers by itself: retry
// with exponential backoff while someone is looking at the window.
export const LIVE_VIEW_RECONNECT_BASE_MS = 1_000
export const LIVE_VIEW_RECONNECT_MAX_MS = 30_000

// The minimized picture is the live view itself, scaled down. The view keeps a
// full-size layout so the remote screen is never asked to redraw at 77px.
const THUMB = { width: 77, height: 48, layoutWidth: 1232, layoutHeight: 768 }

const WINDOW_TOP_CLEARANCE_PX = 64
const MIN_WINDOW_HEIGHT_PX = 160

/**
 * Top edge of the composer the user is looking at, or undefined when none is
 * on screen. Several composers can be mounted (a pane behind Settings, the
 * agent pane); the visible one lowest on the page is the chat box.
 */
export function measureComposerTop(root?: ParentNode): number | undefined {
  const top = measureComposer(root)?.top
  return top === undefined ? undefined : Math.round(top)
}

function measureComposer(root?: ParentNode): DOMRect | undefined {
  root ??= typeof document !== "undefined" ? document : undefined
  if (!root) return undefined
  let best: DOMRect | undefined
  for (const el of root.querySelectorAll<HTMLElement>(".composer-form-body")) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    if (
      rect.top >= window.innerHeight ||
      rect.top < WINDOW_TOP_CLEARANCE_PX + MIN_WINDOW_HEIGHT_PX + COMPUTER_GAP
    )
      continue
    if (!best || rect.top > best.top) best = rect
  }
  return best
}

interface ComputerGeometry {
  viewportWidth: number
  viewportHeight: number
  stage: { left: number; top: number; width: number; height: number }
  /** Bottom edge of the app header, where a stacked view starts. */
  headerBottom: number
  /** The phone agents list covers the chat, so there is nothing to sit beside. */
  home: boolean
  composerTop?: number
  strip?: { left: number; width: number; bottom: number }
}

const visibleRect = (selector: string): DOMRect | undefined => {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return rect
  }
  return undefined
}

/** Reads the page once: the stage, its header, and where the strip rests. */
function measureComputerGeometry(): ComputerGeometry {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const stage = visibleRect(".shell-stage")
  const header = visibleRect(".shell-stage > .shell-header")
  const home = !!document.querySelector(".studio-shell.is-mobile-sidebar-open")
  const composer = home ? undefined : measureComposer()
  const slot = home ? undefined : visibleRect("[data-computer-strip-slot]")
  const search = home ? visibleRect(".mobile-home__search") : undefined
  const anchor = composer ?? search
  // The slot sits above everything the composer shows, context chips included.
  const stripTop = slot
    ? slot.top
    : anchor
      ? anchor.top - COMPUTER_GAP - COMPUTER_STRIP_HEIGHT
      : undefined
  return {
    viewportWidth,
    viewportHeight,
    stage: {
      left: Math.round(stage?.left ?? 0),
      top: Math.round(stage?.top ?? 0),
      width: Math.round(stage?.width ?? viewportWidth),
      height: Math.round(stage?.height ?? viewportHeight),
    },
    headerBottom: Math.round(header?.bottom ?? stage?.top ?? 0),
    home,
    composerTop: composer ? Math.round(composer.top) : undefined,
    strip:
      anchor && stripTop !== undefined
        ? {
            left: Math.round(anchor.left),
            width: Math.round(anchor.width),
            bottom: Math.round(
              viewportHeight - stripTop - COMPUTER_STRIP_HEIGHT
            ),
          }
        : undefined,
  }
}

export function liveViewReconnectDelay(
  attempt: number,
  random: () => number = Math.random
): number {
  const exp = Math.min(
    LIVE_VIEW_RECONNECT_MAX_MS,
    LIVE_VIEW_RECONNECT_BASE_MS * 2 ** Math.max(0, attempt)
  )
  // ±20% jitter so many windows reconnecting after one rollout spread out.
  return Math.round(exp * (0.8 + random() * 0.4))
}

export default function BrowserSurface() {
  const t = useT()
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const mobileCloudBrowserEnabled = useFeature(FLAG_MOBILE_CLOUD_BROWSER)
  const [liveViewFrame, setLiveViewFrame] = createSignal<HTMLIFrameElement>()
  let refreshingTabs = false
  // A plain flag, not only the signal: a signal write is not visible to a
  // read until the next flush, so a second click in the same tick (seen on
  // prod as two activate requests in one millisecond) got past the guard.
  let tabSwitchInFlight = false
  // Session/frame identity may survive a tab switch, including away and back.
  let clipboardTabRevision = 0
  let disposed = false
  let sessionRequestSeq = 0
  let tabsUnavailableForSeq = -1
  let expiredReconnects = 0
  const [autoReconnectAttempts, setAutoReconnectAttempts] = createSignal(0)
  const exhausted = () => autoReconnectAttempts() >= 6
  let autoReconnectTimer: ReturnType<typeof setTimeout> | undefined
  // A fresh ticket (and, for a computer that went to sleep, a wake) is being
  // requested after the live view dropped.
  const [wakingDesktop, setWakingDesktop] = createSignal(false)
  const [offline, setOffline] = createSignal(
    typeof navigator !== "undefined" && navigator.onLine === false
  )
  const [pageHidden, setPageHidden] = createSignal(
    typeof document !== "undefined" && document.visibilityState === "hidden"
  )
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
  const [maximized, setMaximized] = createSignal(false)
  const [handingBack, setHandingBack] = createSignal(false)
  const [mobileZoom, setMobileZoom] = createSignal(1)
  const [mobilePanMode, setMobilePanMode] = createSignal(false)
  const [localStreamState, setLocalStreamState] =
    createSignal<LocalStreamState>("connecting")
  const [localUserControl, setLocalUserControl] = createSignal(false)
  // Keep an already-requested local view rendered even if `local_computers`
  // turns off mid-session; new local-view requests are gated at their entry
  // points instead.
  const localComputer = () => requestedLocalComputer?.()
  const userControl = () =>
    localComputer() ? localUserControl() : browserUserControl()
  const [geometry, setGeometry] = createSignal<ComputerGeometry>(
    measureComputerGeometry(),
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) }
  )
  // The local browser, when docked, already holds the stage's right edge.
  const localBrowserInset = () =>
    dockedBrowserOpen() && window.dittoDesktop?.localBrowser?.dockOpen
      ? dockedBrowserWidth()
      : 0
  const stageWidth = () => geometry().stage.width - localBrowserInset()
  const placement = (): ComputerPlacement => {
    const { stage, headerBottom, home } = geometry()
    if (home) return { kind: "full" }
    return placeComputer(
      {
        width: stageWidth(),
        height: stage.top + stage.height - headerBottom,
      },
      computerDockWidth()
    )
  }
  const coversPage = () => maximized() || placement().kind === "full"
  // Only where it covers the composer does it hide the composer's live button.
  registerComposerOccluder(() => !minimized() && coversPage())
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
  createEffect(
    () => {
      const at = placement()
      if (minimized() || maximized() || mobileCloudMode()) return undefined
      if (at.kind === "side") {
        return { side: "right" as const, size: at.width }
      }
      if (at.kind === "top") {
        return { side: "top" as const, size: at.height + COMPUTER_GAP }
      }
      return undefined
    },
    (dock) => {
      setComputerDock(dock)
    }
  )
  onCleanup(() => setComputerDock(undefined))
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
    setWakingDesktop(false)
    if (result.closed) {
      setAutoReconnectAttempts(0)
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
      // A page-only browser view never reports "connected"; a session that
      // opened is its success signal. A desktop view resets on "connected".
      if (!isDesktopBrowserSession(result.value)) setAutoReconnectAttempts(0)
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
  // A card's "Take control" names a computer, but that computer may have
  // reached the end of its lifetime and be recreated by this very request, so
  // only the server's word that it is running makes this a plain connect.
  const { activeThreadId } = useThreads()
  const activeKgId = useActiveGraphKgID()
  const wantsComputerStatus = () =>
    startingComputer() && isDesktop() && !!requestedBrowserSession?.()?.id
  const computerStatus = useComputers(
    () => activeThreadId() ?? "main",
    () => activeKgId() ?? "",
    wantsComputerStatus
  )
  // true: already running. false: being created or recycled. undefined: not
  // known yet. Retain the last successful answer during background refetch.
  const existingComputerRunning = (): boolean | undefined => {
    if (!wantsComputerStatus()) return undefined
    if (!computerStatus.query.isSuccess) {
      return undefined
    }
    const clouds = computerStatus.computers().filter((c) => c.kind === "cloud")
    // Session ticket IDs and cloud IDs can be distinct. Avoid guessing when ambiguous.
    const cloud =
      clouds.length === 1
        ? clouds[0]
        : clouds.find((c) => c.id === requestedBrowserSession?.()?.id)
    if (!cloud && clouds.length > 1) return undefined
    if (!cloud) return false
    return cloud.cloud?.running ?? cloud.presence === "running"
  }
  const startingTitle = () => {
    if (!isDesktop()) return "Opening the browser…"
    if (!wantsComputerStatus()) return "Starting your computer…"
    const running = existingComputerRunning()
    if (running === true) return "Connecting to your computer…"
    if (running === false) return "Starting your computer…"
    return "Opening your computer…"
  }
  const startingDetail = () =>
    isDesktop() && existingComputerRunning() === true
      ? "getting the live view ready"
      : "a fresh computer can take up to a minute"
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
    clipboardTabRevision += 1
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

  const reconnect = (options: { auto?: boolean } = {}) => {
    clearTimeout(autoReconnectTimer)
    autoReconnectTimer = undefined
    // A manual retry after the first open failed falls back to a default
    // session; an automatic one keeps asking for the computer it was showing.
    if (!options.auto) {
      const req = requestedBrowserSession?.()
      const current = viewSession()
      const errorBelongsToView =
        connectionError() && req && current && req.id === current.id
      if (connectionError() && !errorBelongsToView) {
        clearRequestedBrowserSession?.()
      }
    }
    setConnectionError(false)
    setDisconnected(false)
    setStreamState("idle")
    // Minting a fresh ticket also wakes a computer that went to sleep, which
    // takes a while; say so rather than leaving the dead frame up silently.
    // The view on screen decides: a later tool call can swap the requested
    // session for a page-only one while the desktop is still showing.
    setWakingDesktop(isDesktop() || isDesktopBrowserSession(viewSession()))
    setGeneration((value) => value + 1)
  }
  const retry = () => {
    setAutoReconnectAttempts(0)
    reconnect()
  }

  // Nobody is watching a hidden or minimized window, so it neither wakes the
  // computer nor spends requests; it reconnects as soon as it is seen again.
  const needsRecovery = () =>
    browserOpen?.() !== false &&
    !localComputer() &&
    (disconnected() || connectionError())
  const canAutoRecover = () =>
    !minimized() && !offline() && !pageHidden() && !handingBack()
  createEffect(
    () => needsRecovery() && canAutoRecover(),
    (shouldRecover) => {
      if (!shouldRecover || exhausted()) return
      const delay = liveViewReconnectDelay(autoReconnectAttempts())
      autoReconnectTimer = setTimeout(() => {
        autoReconnectTimer = undefined
        if (disposed || exhausted() || !needsRecovery() || !canAutoRecover())
          return
        setAutoReconnectAttempts((count) => count + 1)
        reconnect({ auto: true })
      }, delay)
      return () => {
        clearTimeout(autoReconnectTimer)
        autoReconnectTimer = undefined
      }
    }
  )
  // Coming back online or to the tab is the moment a drop is most likely
  // fixable, so skip the backoff wait.
  // Callers pass the state their event just changed: a signal write is not
  // visible to a read until the next flush, so offline()/pageHidden() would
  // still report the old value here.
  const reconnectNowIfNeeded = (now: { online: boolean; visible: boolean }) => {
    if (!now.online || !now.visible || exhausted()) return
    if (disposed || !needsRecovery() || minimized() || handingBack()) return
    setAutoReconnectAttempts((count) => count + 1)
    reconnect({ auto: true })
  }

  const clipboardNotice = (
    message: string,
    scope: number,
    options: {
      status?: "info" | "success" | "error"
      description?: string
      afterClose?: boolean
    } = {}
  ): void => {
    if (
      (disposed && !options.afterClose) ||
      scope !== getNotificationScopeRevision()
    )
      return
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

  const captureClipboardContext = () => {
    const scopeRev = getNotificationScopeRevision()
    const session = viewSession()
    const requestSeq = sessionRequestSeq
    const tabRevision = clipboardTabRevision
    return {
      scopeRev,
      remoteScope: sessionScope(),
      isCurrent: () =>
        !disposed &&
        scopeRev === getNotificationScopeRevision() &&
        session === viewSession() &&
        requestSeq === sessionRequestSeq &&
        tabRevision === clipboardTabRevision &&
        !tabSwitchInFlight &&
        browserOpen?.() !== false,
    }
  }

  const pasteClipboard = async () => {
    const context = captureClipboardContext()
    const { scopeRev } = context
    const canPaste = () => {
      if (context.isCurrent()) return true
      clipboardNotice(
        t(msg("Remote browser changed. Try pasting again.")),
        scopeRev
      )
      return false
    }
    if (!canPaste()) return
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
      if (!context.isCurrent()) return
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
      if (!canPaste()) return
      if (!text) {
        clipboardNotice("Clipboard is empty", scopeRev)
        return
      }
      // The toolbar takes focus away from the cross-origin view. Restore it
      // before inserting so the remote page's focused field receives the text.
      liveViewFrame()?.focus()
      const scope = context.remoteScope
      if (scope) {
        await transferBrowserClipboard("paste", text, scope)
      } else {
        await transferBrowserClipboard("paste", text)
      }
      if (!context.isCurrent()) return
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
      if (!context.isCurrent()) return
      clipboardNotice("Couldn’t paste", scopeRev, {
        status: "error",
        description: "Click a text field on the remote page, then try again.",
      })
    }
  }

  const copySelection = async () => {
    const context = captureClipboardContext()
    const { scopeRev } = context
    const canCopy = () => {
      if (context.isCurrent()) return true
      clipboardNotice(
        t(msg("Remote browser changed. Try copying again.")),
        scopeRev
      )
      return false
    }
    if (!canCopy()) return
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard access unavailable")
      const scope = context.remoteScope
      const { text } = scope
        ? await transferBrowserClipboard("copy", "", scope)
        : await transferBrowserClipboard("copy")
      if (!canCopy()) return
      if (!text) {
        clipboardNotice("No text selected", scopeRev, {
          description: "Select text in the remote browser, then copy again.",
        })
        return
      }
      await navigator.clipboard.writeText(text)
      if (!context.isCurrent()) return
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
      if (!context.isCurrent()) return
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
    const scope = sessionScope()
    // Control is Ditto's from the click: get the window off the chat box now
    // and let the save finish in the background. Waiting for the save kept a
    // "Saving…" window over the composer until someone closed it by hand.
    closeBrowser()
    try {
      await suspendBrowserSession(scope)
      clipboardNotice("Session saved — Ditto can continue", scopeRev, {
        afterClose: true,
        status: "success",
      })
    } catch {
      clipboardNotice("Couldn’t save browser session", scopeRev, {
        afterClose: true,
        status: "error",
        description:
          "Control returned to Ditto, but recent page state may not have been saved.",
      })
    } finally {
      setHandingBack(false)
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
    if (state === "connected") {
      expiredReconnects = 0
      setAutoReconnectAttempts(0)
    }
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
      setGeometry(measureComputerGeometry())
    }
    syncViewport()
    window.addEventListener("resize", syncViewport)
    const syncGeometry = () => setGeometry(measureComputerGeometry())
    // The composer grows with a draft and the stage follows the sidebar: track
    // both before paint, so the strip never lags behind the message box.
    const resizes =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(syncGeometry)
        : undefined
    const observed = new Set<Element>()
    const observeLayout = () => {
      for (const el of observed) {
        if (el.isConnected) continue
        resizes?.unobserve(el)
        observed.delete(el)
      }
      for (const el of document.querySelectorAll(
        ".shell-stage, .shell-stage > .shell-header, .composer-form-body, [data-computer-strip-slot]"
      )) {
        if (observed.has(el)) continue
        observed.add(el)
        resizes?.observe(el)
      }
    }
    observeLayout()
    const interval = window.setInterval(refreshTabs, 3_000)
    // Composers mount and unmount with route changes; pick up new ones.
    const layoutInterval = window.setInterval(() => {
      observeLayout()
      syncGeometry()
    }, 500)
    const goOnline = () => {
      setOffline(false)
      reconnectNowIfNeeded({ online: true, visible: !pageHidden() })
    }
    const goOffline = () => setOffline(true)
    const syncVisibility = () => {
      const hidden = document.visibilityState === "hidden"
      setPageHidden(hidden)
      if (!hidden) reconnectNowIfNeeded({ online: !offline(), visible: true })
    }
    window.addEventListener("online", goOnline)
    window.addEventListener("offline", goOffline)
    document.addEventListener("visibilitychange", syncVisibility)
    return () => {
      window.clearInterval(interval)
      window.clearInterval(layoutInterval)
      window.removeEventListener("online", goOnline)
      window.removeEventListener("offline", goOffline)
      document.removeEventListener("visibilitychange", syncVisibility)
      window.removeEventListener("resize", syncViewport)
      resizes?.disconnect()
    }
  })
  // The slot above the composer comes and goes with the minimized strip.
  createEffect(minimized, () => {
    const frame = requestAnimationFrame(() =>
      setGeometry(measureComputerGeometry())
    )
    return () => cancelAnimationFrame(frame)
  })
  onCleanup(() => {
    disposed = true
    clearTimeout(autoReconnectTimer)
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
      const apiOrigin = new URL(getAPIBaseURL(), window.location.origin).origin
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
    // A recycled desktop may come back with a single empty tab. Never
    // label it with the old session title or replay a prior URL.
    if (isDesktop() && tab?.url === "about:blank") return "Blank tab"
    return tab?.title || tab?.url || page?.title || page?.url || ""
  }

  const { isThreadStreaming } = useThreadStreaming()
  const working = () => isThreadStreaming(activeThreadId() ?? "main")
  const lost = () => {
    if (!localComputer()) return disconnected() || connectionError()
    const state = localStreamState()
    return (
      state === "permissions_needed" || state === "offline" || state === "error"
    )
  }
  const reconnecting = () =>
    localComputer()
      ? localStreamState() === "connecting"
      : !viewSession() ||
        streamState() === "reconnecting" ||
        streamState() === "recovering"

  // One status, in words, for the strip and the control bar.
  const status = (): {
    tone: ComputerStripTone
    title: string
    detail: string
  } => {
    const label = localComputer()
      ? localComputer()?.computerName || "Local Mac"
      : desktopHeaderLabel()
    if (lost()) {
      return {
        tone: "lost",
        title: t(msg("Can’t reach the computer")),
        detail: localComputer() ? label : t(msg("Your session is saved")),
      }
    }
    if (reconnecting()) {
      return {
        tone: "idle",
        title: viewSession() ? t(msg("Reconnecting…")) : t(msg("Connecting…")),
        detail: label,
      }
    }
    if (userControl()) {
      return {
        tone: "you",
        title: t(msg("You have control")),
        detail: label,
      }
    }
    if (working()) {
      return {
        tone: "working",
        title: t(msg("Ditto is working")),
        detail: label,
      }
    }
    return {
      tone: "idle",
      title:
        localComputer() || isDesktop()
          ? t(msg("Live computer"))
          : t(msg("Live browser")),
      detail: label,
    }
  }
  const canHandBackFromStrip = () => status().tone === "you" && !localComputer()
  const canRetryFromStrip = () => status().tone === "lost" && !localComputer()
  const stripActionLabel = () => {
    if (canHandBackFromStrip()) return t(msg("Hand back"))
    if (canRetryFromStrip()) return t(msg("Reconnect"))
    return t(msg("Open"))
  }
  const openLiveView = () => setMinimized(false)
  const runStripAction = () => {
    if (canHandBackFromStrip()) return handBack()
    if (canRetryFromStrip()) retry()
    openLiveView()
  }
  const takeControl = () => {
    setBrowserUserControl(true)
    liveViewFrame()?.focus()
  }
  // A computer saves its session on hand-back; a page view has none to save.
  const handBack = () => {
    if (isDesktop()) void handBackToDitto()
    else setBrowserUserControl(false)
  }
  const thumbnailShown = () =>
    !lost() && !reconnecting() && (!!viewSession() || !!localComputer())
  // Never display:none and never moved in the DOM: the view's ticket is
  // single-use, so the same frame has to become the thumbnail and grow back.
  const liveViewStyle = (): JSX.CSSProperties =>
    minimized()
      ? {
          position: "absolute",
          top: "8px",
          left: "8px",
          width: `${THUMB.width}px`,
          height: `${THUMB.height}px`,
          "border-radius": "10px",
          overflow: "hidden",
          "pointer-events": "none",
          visibility: thumbnailShown() ? undefined : "hidden",
        }
      : {}
  const thumbnailLayout = (): JSX.CSSProperties =>
    minimized()
      ? {
          width: `${THUMB.layoutWidth}px`,
          height: `${THUMB.layoutHeight}px`,
          "max-width": "none",
          transform: `scale(${THUMB.width / THUMB.layoutWidth})`,
          "transform-origin": "0 0",
        }
      : {}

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
    const { viewportWidth, viewportHeight, stage, headerBottom, strip } =
      geometry()
    if (minimized()) {
      const base = { height: `${COMPUTER_STRIP_HEIGHT}px` }
      return strip
        ? {
            ...base,
            left: `${strip.left}px`,
            width: `${strip.width}px`,
            bottom: `${strip.bottom}px`,
          }
        : {
            ...base,
            "box-shadow": WINDOW_SHADOW,
            right: "1.5rem",
            bottom: "1.5rem",
            width: "min(26rem, calc(100vw - 3rem))",
          }
    }
    const at = placement()
    if (mobileCloudMode() || at.kind === "full") {
      return {
        inset: "0",
        "padding-top": "env(safe-area-inset-top, 0px)",
        "padding-bottom": "env(safe-area-inset-bottom, 0px)",
      }
    }
    if (maximized()) return { "box-shadow": WINDOW_SHADOW, inset: "0.5rem" }
    const stageRight =
      viewportWidth - stage.left - stage.width + localBrowserInset()
    if (at.kind === "side") {
      return {
        top: `calc(var(--app-desktop-safe-top, 0px) + ${COMPUTER_GAP}px)`,
        bottom: `${COMPUTER_GAP}px`,
        right: `${stageRight + COMPUTER_GAP}px`,
        width: `${at.width - COMPUTER_GAP}px`,
      }
    }
    return {
      top: `${headerBottom}px`,
      left: `${stage.left + COMPUTER_GAP}px`,
      width: `${stageWidth() - COMPUTER_GAP * 2}px`,
      height: `${Math.min(at.height, viewportHeight - headerBottom)}px`,
    }
  }

  // Dragging captures the pointer, so the live view cannot swallow the drag.
  let resizeFrom: { x: number; width: number } | undefined
  const sideWidth = () => {
    const at = placement()
    return at.kind === "side" ? at.width : COMPUTER_DOCK_MIN_WIDTH
  }
  const setSideWidth = (width: number) => {
    const next = clampComputerDockWidth(width, stageWidth())
    setComputerDockWidth(next)
    return next
  }
  const beginResize = (
    event: PointerEvent & { currentTarget: HTMLElement }
  ) => {
    event.preventDefault()
    resizeFrom = { x: event.clientX, width: sideWidth() }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveResize = (event: PointerEvent) => {
    if (!resizeFrom) return
    setSideWidth(resizeFrom.width + resizeFrom.x - event.clientX)
  }
  const endResize = () => {
    if (!resizeFrom) return
    resizeFrom = undefined
    persistComputerDockWidth(sideWidth())
  }
  const nudgeResize = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 64 : 16
    const delta =
      event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0
    if (!delta) return
    event.preventDefault()
    persistComputerDockWidth(setSideWidth(sideWidth() + delta))
  }

  const strip = () => (
    <ComputerStrip
      title={status().title}
      detail={status().detail}
      tone={status().tone}
      actionLabel={stripActionLabel()}
      onAction={runStripAction}
      onOpen={openLiveView}
      onClose={closeBrowser}
    />
  )

  return (
    <section
      class={[
        "fixed flex min-w-56 flex-col overflow-hidden",
        // Covering the page it sits above the shell; docked it is part of it,
        // so menus and dialogs still open over it.
        !minimized() && (mobileCloudMode() || coversPage()) ? "z-[90]" : "z-40",
        minimized()
          ? "rounded-2xl bg-card ring-1"
          : mobileCloudMode() || placement().kind === "full"
            ? "rounded-none bg-background"
            : "rounded-2xl bg-card ring-1 ring-foreground/10",
        minimized() &&
          (status().tone === "you"
            ? "ring-amber-400/70"
            : status().tone === "lost"
              ? "ring-destructive/60"
              : "ring-foreground/15"),
      ]}
      style={windowStyle()}
      data-main-surface="browser"
      data-computer-view={
        minimized() ? "minimized" : maximized() ? "maximized" : placement().kind
      }
      aria-label="Remote browser"
    >
      <Show
        when={!mobileCloudMode()}
        fallback={
          <>
            <Show when={minimized()}>{strip()}</Show>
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
        {/* Moving a frame in the page reloads it, and the view's ticket is
            spent by then. These wrappers (no box of their own) are always
            here, so what comes and goes in them never moves the live view. */}
        <div class="contents">
          <Show when={minimized()}>{strip()}</Show>
          <Show
            when={!minimized() && !maximized() && placement().kind === "side"}
          >
            <div
              class="absolute inset-y-0 left-0 z-20 w-2 cursor-col-resize touch-none outline-none hover:bg-foreground/10 focus-visible:bg-ring"
              role="separator"
              aria-orientation="vertical"
              aria-label={t(msg("Resize live computer"))}
              aria-valuemin={COMPUTER_DOCK_MIN_WIDTH}
              aria-valuemax={clampComputerDockWidth(Infinity, stageWidth())}
              aria-valuenow={sideWidth()}
              tabindex="0"
              onPointerDown={beginResize}
              onPointerMove={moveResize}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={nudgeResize}
            />
          </Show>
          {/* The bar has to stay visible because the live view is a cross-origin
            iframe, so the page never sees a hover over it. */}
          <Show when={!minimized()}>
            <div class="flex h-13 shrink-0 select-none items-center gap-1 pl-4 pr-2">
              <Show
                when={showTabStrip()}
                fallback={
                  <div class="flex min-w-0 flex-1 items-center gap-2">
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
                            "bg-muted text-foreground":
                              tab.id === selectedTabID(),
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
              <div class="flex shrink-0 items-center gap-1 text-muted-foreground">
                <Button
                  variant="secondary"
                  size="sm"
                  class="h-11 gap-1.5 rounded-full px-3.5 text-sm font-semibold sm:h-9"
                  aria-label={t(msg("Minimize live view"))}
                  onClick={() => setMinimized(true)}
                >
                  <ChevronDown size={16} aria-hidden="true" />
                  {t(msg("Minimize"))}
                </Button>
                <Show when={placement().kind !== "full"}>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-9 rounded-full text-current"
                    aria-label={
                      maximized()
                        ? t(msg("Exit full screen"))
                        : t(msg("Full screen"))
                    }
                    title={
                      maximized()
                        ? t(msg("Exit full screen"))
                        : t(msg("Full screen"))
                    }
                    onClick={() => setMaximized((value) => !value)}
                  >
                    <Show when={maximized()} fallback={<Maximize2 size={15} />}>
                      <Minimize2 size={15} />
                    </Show>
                  </Button>
                </Show>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-11 rounded-full text-current sm:size-9"
                  aria-label={t(msg("Close live view"))}
                  title={t(msg("Close live view"))}
                  onClick={closeBrowser}
                >
                  <X size={16} />
                </Button>
              </div>
            </div>
          </Show>
        </div>

        <Show when={localComputer()} keyed>
          {(req) => (
            <div
              id="local-computer-panel"
              class="relative flex min-h-0 flex-1 flex-col"
              style={liveViewStyle()}
              inert={minimized()}
              role="region"
              aria-label={`${req.computerName || "Local Mac"} live view`}
            >
              <LocalComputerLiveView
                computerId={req.computerId}
                computerName={req.computerName}
                focusTarget={req.focusTarget}
                minimized={minimized()}
                onStateChange={({ streamState: next, controlState }) => {
                  setLocalStreamState(next)
                  setLocalUserControl(controlState === "human")
                }}
              />
            </div>
          )}
        </Show>

        <div class="contents">
          <Show
            when={
              !minimized() &&
              !localComputer() &&
              (streamState() === "recovering" ||
                streamState() === "reconnecting")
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

          <Show
            when={
              !minimized() &&
              !localComputer() &&
              wakingDesktop() &&
              !startingComputer()
            }
          >
            <div
              class="flex shrink-0 items-center gap-2 bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              <Loader2 size={13} class="shrink-0 animate-spin" />
              <span>Starting up the desktop… Your session is safe.</span>
            </div>
          </Show>

          <Show
            when={
              !minimized() &&
              !localComputer() &&
              disconnected() &&
              !connectionError()
            }
          >
            <div
              class="flex shrink-0 items-center justify-between gap-3 bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              <span class="flex min-w-0 items-center gap-2">
                <Show
                  when={offline() || exhausted()}
                  fallback={<Loader2 size={13} class="shrink-0 animate-spin" />}
                >
                  <span
                    class="size-2 shrink-0 rounded-full bg-amber-500"
                    aria-hidden="true"
                  />
                </Show>
                <span>
                  {offline()
                    ? "You’re offline. The live view reconnects when you’re back online."
                    : exhausted()
                      ? "Live view interrupted. Reconnect to try again."
                      : "Live view interrupted. Reconnecting automatically… Your session is saved."}
                </span>
              </span>
              <Button
                variant="outline"
                size="sm"
                class="h-7 shrink-0"
                disabled={offline()}
                onClick={retry}
              >
                Reconnect now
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
                  {offline()
                    ? "You’re offline. Your saved session is safe; it reconnects when you’re back online."
                    : exhausted()
                      ? "Automatic retries paused. Your saved session is safe."
                      : "Your saved session is safe. Retrying automatically…"}
                </div>
              </div>
              <Button onClick={retry} disabled={offline()}>
                Try again now
              </Button>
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
                <div class="font-medium">{startingTitle()}</div>
                <div class="mt-1 text-sm text-muted-foreground tabular-nums">
                  {startingSeconds()}s · {startingDetail()}
                </div>
              </div>
            </div>
          </Show>
        </div>

        <Show when={!localComputer() ? viewSession() : undefined} keyed>
          {(value) => (
            <div
              id="remote-browser-panel"
              class="relative min-h-0 flex-1"
              style={
                connectionError() && !minimized()
                  ? { display: "none" }
                  : liveViewStyle()
              }
              inert={minimized()}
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
                class="block h-full w-full border-0 bg-black"
                style={thumbnailLayout()}
                tabindex={userControl() ? undefined : -1}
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
              {/* Watching: a click asks for control instead of landing in the
                  middle of Ditto's work. The labelled button below is the
                  keyboard route. */}
              <Show when={!minimized() && !userControl()}>
                <div
                  class="absolute inset-0 cursor-pointer"
                  title={t(msg("Click to take control"))}
                  data-testid="live-view-watch-shield"
                  onClick={takeControl}
                />
              </Show>
            </div>
          )}
        </Show>

        <div class="contents">
          <Show
            when={
              !minimized() &&
              !localComputer() &&
              viewSession() &&
              !connectionError()
            }
          >
            <div
              class="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2.5 sm:pl-4"
              data-testid="live-view-control-bar"
            >
              <span class="flex min-w-32 flex-1 items-center gap-2 text-sm font-semibold">
                <span
                  class={[
                    "size-2 shrink-0 rounded-full",
                    userControl()
                      ? "bg-amber-400"
                      : working()
                        ? "bg-[var(--app-attention)]"
                        : "bg-muted-foreground",
                  ]}
                  aria-hidden="true"
                />
                <span aria-live="polite">
                  {userControl()
                    ? t(msg("You have control"))
                    : working()
                      ? t(msg("Ditto is working"))
                      : t(msg("Watching live"))}
                </span>
              </span>
              <Show
                when={userControl()}
                fallback={
                  <Button
                    size="sm"
                    class="h-11 gap-1.5 rounded-full px-4 text-sm font-semibold max-sm:w-full sm:h-10"
                    onClick={takeControl}
                  >
                    <Hand size={16} aria-hidden="true" />
                    {t(msg("Take control"))}
                  </Button>
                }
              >
                <div class="flex items-center gap-1 max-sm:order-last max-sm:w-full max-sm:*:flex-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    class="h-11 gap-1.5 rounded-full px-3 text-sm sm:h-10"
                    aria-label="Paste from clipboard into remote browser"
                    title="Paste from clipboard"
                    onClick={pasteClipboard}
                  >
                    <ClipboardPaste size={15} aria-hidden="true" />
                    Paste
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="h-11 gap-1.5 rounded-full px-3 text-sm sm:h-10"
                    aria-label="Copy selected remote browser text"
                    title="Copy selected text"
                    onClick={copySelection}
                  >
                    <Clipboard size={15} aria-hidden="true" />
                    Copy
                  </Button>
                  <Show when={isDesktop()}>
                    <Button
                      variant="secondary"
                      size="sm"
                      class="h-11 gap-1.5 rounded-full px-3 text-sm sm:h-10"
                      aria-label="Open Ditto Vault"
                      title="Save or manage website logins in Ditto Vault"
                      onClick={() => {
                        setBrowserMinimized(true)
                        requestSettings("secrets")
                      }}
                    >
                      <KeyRound size={15} aria-hidden="true" />
                      Vault
                    </Button>
                  </Show>
                </div>
                <Button
                  size="sm"
                  class="h-11 gap-1.5 rounded-full bg-amber-400 px-4 text-sm font-semibold text-amber-950 hover:bg-amber-300 sm:h-10"
                  aria-label={
                    isDesktop()
                      ? "Save session and hand control back to Ditto"
                      : "Hand control back to Ditto"
                  }
                  aria-busy={handingBack() ? "true" : undefined}
                  disabled={handingBack()}
                  onClick={handBack}
                >
                  <Show when={handingBack()} fallback={<Check size={15} />}>
                    <Loader2 size={15} class="animate-spin" />
                  </Show>
                  {handingBack() ? t(msg("Saving…")) : t(msg("Hand back"))}
                </Button>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  )
}
