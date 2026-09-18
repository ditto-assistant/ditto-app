import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  lazy,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js"
import QuickSearch from "@/components/QuickSearch"
import type { LoadOlderMessagesControl } from "@/components/ChatFeed"
import V2ActivityIsland from "@/components/v2/V2ActivityIsland"
import {
  toggleV2NotificationsPopover,
  v2NotificationsPopoverOpen,
} from "@/components/v2/v2Notifications"
import { ChevronUp, Loader2 } from "@/components/v2/V2AppIcons"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import V2MobileAppMenu from "@/components/v2/V2MobileAppMenu"
import V2MobileSidebarWave from "@/components/v2/V2MobileSidebarWave"
import { V2ChatsSidebarMenu } from "@/components/v2/V2ChatsSidebarMenu"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ContactSheet from "@/components/v2/V2ContactSheet"
import { buildV2SidebarHierarchy } from "@/components/v2/v2SidebarHierarchy"
import V2SurfaceSkeleton from "@/components/v2/V2SurfaceSkeleton"
import V2ProfileMenu, {
  useV2ProfileIdentity,
} from "@/components/v2/V2ProfileMenu"
import V2SidebarContext from "@/components/v2/V2SidebarContext"
import {
  useV2ShellNavigation,
  V2ShellNavigationContext,
} from "@/components/v2/V2ShellNavigationContext"
import { V2DestinationButton } from "@/components/v2/V2MobileNavigation"
import V2FileSuggestionsReviewDialog from "@/components/v2/V2FileSuggestionsReviewDialog"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import type { MobileChatNavigationRequest } from "./v2MobileChatNavigation"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { ModalId, useModal } from "@/hooks/useModal"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { getPlatformInfo } from "@/lib/platform"
import { track } from "@/lib/analytics"
import {
  captureChatScrollState,
  restoreChatScrollState,
} from "@/lib/chat-scroll"
import { useThreads } from "@/hooks/useThreads"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import {
  rightPaneTab,
  rightSidebarOpen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { msg, T, useT } from "@/i18n"
import {
  activateModalFocusTrap,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import {
  V2_DESKTOP_MEDIA_QUERY,
  V2_PRIMARY_DESTINATIONS,
  v2DestinationForSurface,
} from "@/lib/v2Shell"
import {
  clampDesktopSidebarWidth,
  desktopSidebarMaxWidth,
  loadDesktopSidebarWidth,
  persistDesktopSidebarWidth,
  V2_DESKTOP_SIDEBAR_KEYBOARD_COARSE_STEP,
  V2_DESKTOP_SIDEBAR_KEYBOARD_STEP,
  V2_DESKTOP_SIDEBAR_MIN_WIDTH,
} from "@/components/v2/v2DesktopSidebarWidth"
import "./v2.css"
import "./V2DesktopWorkspaceEdge.css"

const V2_MOBILE_SIDEBAR_TRANSITION_MS = 240
const V2_MOBILE_SIDEBAR_EDGE_WIDTH = 24
const V2_MOBILE_SIDEBAR_PWA_EDGE_WIDTH = 56
const V2_MOBILE_SIDEBAR_GESTURE_SLOP = 8
const V2_MOBILE_SIDEBAR_OPEN_THRESHOLD = 48
const V2_DESKTOP_SIDEBAR_STORAGE_KEY = "ditto.v2.desktopSidebarCollapsed"

function loadDesktopSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  try {
    return (
      window.localStorage.getItem(V2_DESKTOP_SIDEBAR_STORAGE_KEY) === "true"
    )
  } catch {
    return false
  }
}

function persistDesktopSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(
      V2_DESKTOP_SIDEBAR_STORAGE_KEY,
      String(collapsed)
    )
  } catch {
    // A blocked localStorage only makes the preference session-scoped.
  }
}

type SidebarTouchOpenGesture = {
  identifier: number
  intent: "pending" | "horizontal"
  lastX: number
  lastY: number
  startX: number
  startY: number
}

const sidebarOpenGestureIntent = (
  deltaX: number,
  deltaY: number
): "pending" | "horizontal" | "cancel" => {
  if (Math.hypot(deltaX, deltaY) < V2_MOBILE_SIDEBAR_GESTURE_SLOP) {
    return "pending"
  }
  return deltaX > 0 && deltaX > Math.abs(deltaY) * 1.2 ? "horizontal" : "cancel"
}

const V2ContextRightPane = lazy(
  () => import("@/components/v2/V2ContextRightPane")
)

interface V2ShellProps {
  chatFeed: JSX.Element
  loadOlderMessagesControl?: LoadOlderMessagesControl | null
}

export default function V2Shell(props: V2ShellProps) {
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const { isPWA } = getPlatformInfo()
  const t = useT()
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = createSignal(
    loadDesktopSidebarCollapsed()
  )
  // `null` keeps the responsive CSS default (clamp(292px, 22vw, 316px)); a
  // number pins the grid track to the width the user dragged to.
  const [desktopSidebarWidth, setDesktopSidebarWidth] = createSignal<
    number | null
  >(loadDesktopSidebarWidth())
  const [desktopSidebarResizing, setDesktopSidebarResizing] =
    createSignal(false)
  const [sidebarOpen, setSidebarOpen] = createSignal(false)
  const [contactSheetId, setContactSheetId] = createSignal<string | null>(null)
  const [mobileContactSurfaceId, setMobileContactSurfaceId] = createSignal<
    string | null
  >(null)
  const [contactContext, setContactContext] = createSignal<{
    contactId: string
    threadId: string
  } | null>(null)
  const [sidebarClosing, setSidebarClosing] = createSignal(false)
  const [sidebarDragging, setSidebarDragging] = createSignal(false)
  const [sidebarDragOffset, setSidebarDragOffset] = createSignal(0)
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const { activeThreadId } = useThreads()
  const [chatNavigationRequest, setChatNavigationRequest] =
    createSignal<MobileChatNavigationRequest>()
  createEffect(
    on([() => user()?.uid, activeKgID, isDesktop, mainSurface], () => {
      setContactSheetId(null)
    })
  )
  createEffect(
    on([() => user()?.uid, activeKgID, isDesktop], () => {
      setMobileContactSurfaceId(null)
    })
  )
  createEffect(
    on([mainSurface, activeThreadId], () => setMobileContactSurfaceId(null), {
      defer: true,
    })
  )
  createEffect(
    on([() => user()?.uid, activeKgID, isDesktop], () =>
      setContactContext(null)
    )
  )
  const shellSurfaces = useSurfaceCoordinator()
  const shellModal = useModal()
  // Search shares the persistent header on every viewport.
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const openQuickSearch = (
    entry: "keyboard_shortcut" | "sidebar" | "header"
  ): void => {
    track("search", { action: "view", entry })
    // Hand off directly from the mobile drawer so its modal lock and delayed
    // focus restoration cannot keep the header input behind an inert surface.
    if (sidebarMounted()) {
      clearSidebarCloseTimer()
      setSidebarDragging(false)
      setSidebarDragOffset(0)
      setSidebarClosing(false)
      setSidebarOpen(false)
      sidebarReturnFocus = null
    }
    setQuickSearchOpen(true)
    // Focus the connected field inside the tap handler, preserving the mobile
    // keyboard's user gesture. QuickSearch also retries after cold loading.
    const input = shellRef?.querySelector<HTMLInputElement>(
      ".v2-quick-search.is-header input"
    )
    input?.focus({ preventScroll: true })
    if (input) restoreFocusAfterModalClose(input)
  }
  const dismissQuickSearch = (): void => {
    setQuickSearchOpen(false)
    requestAnimationFrame(() => {
      if (quickSearchOpen()) return
      const trigger =
        shellRef?.querySelector<HTMLButtonElement>(
          ".v2-header-search-trigger"
        ) ??
        shellRef?.querySelector<HTMLButtonElement>(".v2-profile-menu-trigger")
      trigger?.focus({ preventScroll: true })
      restoreFocusAfterModalClose(trigger)
    })
  }
  let sidebarCloseTimer: ReturnType<typeof setTimeout> | undefined
  const pendingChatSearchFocusTimers = new Set<number>()
  let chatSearchFocusToken = 0
  let sidebarReturnFocus: HTMLElement | null = null
  let sidebarDragStartX = 0
  let sidebarRevealWidth = 0
  let shellRef: HTMLDivElement | undefined
  let sidebarTouchOpenGesture: SidebarTouchOpenGesture | null = null

  const clearSidebarCloseTimer = (): void => {
    if (sidebarCloseTimer === undefined) return
    clearTimeout(sidebarCloseTimer)
    sidebarCloseTimer = undefined
  }
  const openSidebar = (returnFocusTo?: HTMLElement): void => {
    setChatNavigationRequest(undefined)
    clearSidebarCloseTimer()
    sidebarTouchOpenGesture = null
    sidebarReturnFocus =
      returnFocusTo ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    setSidebarClosing(false)
    setSidebarOpen(true)
  }
  const openChatNavigation = (
    kind: "owner" | "search",
    returnFocusTo?: HTMLElement
  ): void => {
    batch(() => {
      if (!sidebarOpen()) openSidebar()
      // A touch click need not focus its button before the drawer opens.
      if (returnFocusTo) sidebarReturnFocus = returnFocusTo
      setChatNavigationRequest({
        kind,
        userId: user()?.uid,
        kgID: activeKgID(),
        threadId: activeThreadId(),
        pendingAgentId: pendingAgentThread()?.agentId ?? null,
      })
    })
  }
  const closeSidebar = (): void => {
    if (!sidebarOpen()) return
    cancelPendingChatSearchFocus()
    clearSidebarCloseTimer()
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    // Keep the underlying menu mounted before the foreground sheet starts its
    // return transition. Reversing these two writes briefly unmounted the menu
    // and made the close animation reveal an empty canvas.
    setSidebarClosing(true)
    setSidebarOpen(false)
    sidebarCloseTimer = setTimeout(() => {
      sidebarCloseTimer = undefined
      setSidebarClosing(false)
      restoreFocusAfterModalClose(sidebarReturnFocus)
      sidebarReturnFocus = null
    }, V2_MOBILE_SIDEBAR_TRANSITION_MS)
  }
  const sidebarMounted = (): boolean =>
    !isDesktop() && (sidebarOpen() || sidebarClosing())
  const desktopContextPaneOpen = (): boolean =>
    isDesktop() &&
    mainSurface() !== "files" &&
    mainSurface() !== "agent-tasks" &&
    rightSidebarOpen()
  let previewOwnerUserID = user()?.uid ?? null

  createEffect(() => {
    const nextUserID = user()?.uid ?? null
    if (nextUserID === previewOwnerUserID) return
    previewOwnerUserID = nextUserID
    setRightSidebarOpen(false)
  })
  const desktopContextPaneVisible = (): boolean =>
    desktopShowsContextPane() && !desktopSidebarCollapsed()
  const toggleDesktopSidebar = (): void => {
    const collapsed = !desktopSidebarCollapsed()
    setDesktopSidebarCollapsed(collapsed)
    persistDesktopSidebarCollapsed(collapsed)
  }

  // Panel resizing. The handle is a `role="separator"` on the panel's trailing
  // edge; dragging it writes `--v2-desktop-sidebar-width`, which the desktop
  // grid reads for its first track. Arrow keys move it too, so the split is
  // reachable without a pointer.
  let sidebarResizeStartX = 0
  let sidebarResizeStartWidth = 0
  let desktopSidebarRef: HTMLElement | undefined

  const measuredDesktopSidebarWidth = (): number =>
    desktopSidebarRef?.getBoundingClientRect().width ??
    desktopSidebarWidth() ??
    V2_DESKTOP_SIDEBAR_MIN_WIDTH

  // `role="separator"` with a tabindex is a window splitter, which owes ARIA a
  // real `aria-valuenow` even before the first drag — and the untouched default
  // is a viewport-relative clamp only the layout knows. Observing the panel
  // keeps the reported value and range honest through drags and window resizes.
  const [desktopSidebarBounds, setDesktopSidebarBounds] = createSignal({
    width: desktopSidebarWidth() ?? V2_DESKTOP_SIDEBAR_MIN_WIDTH,
    viewport: typeof window === "undefined" ? 0 : window.innerWidth,
  })

  const observeDesktopSidebarBounds = (element: HTMLElement): void => {
    desktopSidebarRef = element
    const sync = (): void => {
      setDesktopSidebarBounds({
        width: Math.round(element.getBoundingClientRect().width),
        viewport: window.innerWidth,
      })
    }
    sync()
    // ResizeObserver is absent in some test environments; the window listener
    // alone still covers every case that changes the reported range.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync)
    observer?.observe(element)
    window.addEventListener("resize", sync)
    onCleanup(() => {
      observer?.disconnect()
      window.removeEventListener("resize", sync)
      if (desktopSidebarRef === element) desktopSidebarRef = undefined
    })
  }

  const resizeDesktopSidebar = (width: number | null): void => {
    const container = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    const snapshot = container ? captureChatScrollState(container) : null
    setDesktopSidebarWidth(width)
    // Wait for Solid's event batch to apply the grid width before measuring
    // reflow. Restore before the next pointer event so each drag step retains
    // the same reading anchor, or follows the bottom for a pinned reader.
    if (container && snapshot) {
      queueMicrotask(() => {
        if (container.isConnected && isDesktop())
          restoreChatScrollState(snapshot, { container })
      })
    }
  }

  const commitDesktopSidebarWidth = (width: number): number => {
    const next = clampDesktopSidebarWidth(width, window.innerWidth)
    resizeDesktopSidebar(next)
    return next
  }

  const beginDesktopSidebarResize = (
    event: PointerEvent & { currentTarget: HTMLElement }
  ): void => {
    if (event.button !== 0) return
    event.preventDefault()
    sidebarResizeStartX = event.clientX
    sidebarResizeStartWidth = measuredDesktopSidebarWidth()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDesktopSidebarResizing(true)
  }

  const updateDesktopSidebarResize = (event: PointerEvent): void => {
    if (!desktopSidebarResizing()) return
    event.preventDefault()
    commitDesktopSidebarWidth(
      sidebarResizeStartWidth + (event.clientX - sidebarResizeStartX)
    )
  }

  const finishDesktopSidebarResize = (): void => {
    if (!desktopSidebarResizing()) return
    setDesktopSidebarResizing(false)
    persistDesktopSidebarWidth(desktopSidebarWidth())
  }

  // The captured handle can disappear before it receives pointerup (for
  // example, when a resized window switches to the mobile drawer).
  createEffect(() => {
    if (!isDesktop() || !desktopContextPaneVisible())
      finishDesktopSidebarResize()
  })

  // Re-clamping here rather than rewriting storage means shrinking the window
  // borrows width from the panel without discarding the user's preference —
  // widening it again restores the width they chose.
  const desktopSidebarTrackWidth = createMemo(() => {
    const preferred = desktopSidebarWidth()
    if (preferred === null) return null
    return clampDesktopSidebarWidth(preferred, desktopSidebarBounds().viewport)
  })

  const resetDesktopSidebarWidth = (): void => {
    resizeDesktopSidebar(null)
    persistDesktopSidebarWidth(null)
  }

  // The window-splitter keyboard contract: arrows nudge (Shift for a coarse
  // step), Home/End jump to the extremes, Enter restores the default — the
  // keyboard equivalent of double-clicking the handle.
  const nudgeDesktopSidebarWidth = (event: KeyboardEvent): void => {
    if (event.key === "Enter") {
      event.preventDefault()
      resetDesktopSidebarWidth()
      return
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      persistDesktopSidebarWidth(
        commitDesktopSidebarWidth(
          event.key === "Home"
            ? V2_DESKTOP_SIDEBAR_MIN_WIDTH
            : desktopSidebarMaxWidth(window.innerWidth)
        )
      )
      return
    }
    const direction =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0
    if (direction === 0) return
    event.preventDefault()
    const step = event.shiftKey
      ? V2_DESKTOP_SIDEBAR_KEYBOARD_COARSE_STEP
      : V2_DESKTOP_SIDEBAR_KEYBOARD_STEP
    persistDesktopSidebarWidth(
      commitDesktopSidebarWidth(
        measuredDesktopSidebarWidth() + direction * step
      )
    )
  }

  const chatSearchInput = (): HTMLInputElement | undefined =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>(
        isDesktop()
          ? "[data-v2-chat-search-input='true']"
          : "#v2-mobile-sidebar [data-v2-agent-search]"
      )
    ).find(
      (input) =>
        input.isConnected &&
        !input.closest("[inert], [aria-hidden='true']") &&
        !input.disabled
    )

  const cancelPendingChatSearchFocus = (): void => {
    chatSearchFocusToken += 1
    for (const timer of pendingChatSearchFocusTimers) window.clearTimeout(timer)
    pendingChatSearchFocusTimers.clear()
  }

  const focusChatSearchInput = (): boolean => {
    const input = chatSearchInput()
    if (!input) return false
    input.focus({ preventScroll: true })
    input.select()
    return document.activeElement === input
  }

  const openFocusedChatSearch = (): void => {
    cancelPendingChatSearchFocus()
    if (!isDesktop()) {
      // Search lives only in the drawer; leave the selected transcript and
      // composer mounted underneath it, including unsent drafts.
      openChatNavigation("search")
    } else {
      if (focusChatSearchInput()) return
      shellSurfaces.openChatDirectory()
    }
    const focusToken = chatSearchFocusToken
    for (const delay of [0, 60, 160, 320]) {
      const timer = window.setTimeout(() => {
        pendingChatSearchFocusTimers.delete(timer)
        if (focusToken !== chatSearchFocusToken) return
        if (focusChatSearchInput()) cancelPendingChatSearchFocus()
      }, delay)
      pendingChatSearchFocusTimers.add(timer)
    }
  }

  const beginSidebarCloseGesture = (
    event: PointerEvent & { currentTarget: HTMLButtonElement }
  ): void => {
    if (!sidebarOpen()) return
    sidebarDragStartX = event.clientX
    const measuredRevealWidth =
      document.getElementById("v2-mobile-sidebar")?.getBoundingClientRect()
        .width ?? 0
    sidebarRevealWidth =
      measuredRevealWidth > 0
        ? measuredRevealWidth
        : Math.min(window.innerWidth - 44, 360)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setSidebarDragOffset(0)
    setSidebarDragging(true)
  }

  const updateSidebarCloseGesture = (event: PointerEvent): void => {
    if (!sidebarDragging()) return
    const delta = Math.min(0, event.clientX - sidebarDragStartX)
    setSidebarDragOffset(Math.max(-sidebarRevealWidth, delta))
  }

  const finishSidebarCloseGesture = (): void => {
    if (!sidebarDragging()) return
    const shouldClose = sidebarDragOffset() <= -40
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    if (shouldClose) closeSidebar()
  }

  const beginSidebarTouchOpenGesture = (event: TouchEvent): void => {
    if (isDesktop() || sidebarMounted() || event.touches.length !== 1) {
      sidebarTouchOpenGesture = null
      return
    }

    const touch = event.changedTouches[0]
    const edgeWidth = isPWA
      ? V2_MOBILE_SIDEBAR_PWA_EDGE_WIDTH
      : V2_MOBILE_SIDEBAR_EDGE_WIDTH
    if (!touch || touch.clientX > edgeWidth) return
    sidebarTouchOpenGesture = {
      identifier: touch.identifier,
      intent: "pending",
      lastX: touch.clientX,
      lastY: touch.clientY,
      startX: touch.clientX,
      startY: touch.clientY,
    }
  }

  const updateSidebarTouchOpenGesture = (event: TouchEvent): void => {
    const gesture = sidebarTouchOpenGesture
    if (!gesture) return
    const touch = Array.from(event.touches).find(
      (candidate) => candidate.identifier === gesture.identifier
    )
    if (!touch) return

    gesture.lastX = touch.clientX
    gesture.lastY = touch.clientY
    if (gesture.intent === "pending") {
      const intent = sidebarOpenGestureIntent(
        touch.clientX - gesture.startX,
        touch.clientY - gesture.startY
      )
      if (intent === "pending") return
      if (intent === "cancel") {
        sidebarTouchOpenGesture = null
        return
      }
      gesture.intent = "horizontal"
    }

    // The listener is explicitly non-passive so WKWebView hands a horizontal
    // edge swipe to the app while vertical intent remains native scrolling.
    event.preventDefault()
  }

  const finishSidebarTouchOpenGesture = (event: TouchEvent): void => {
    const gesture = sidebarTouchOpenGesture
    if (!gesture) return
    const touch = Array.from(event.changedTouches).find(
      (candidate) => candidate.identifier === gesture.identifier
    )
    const endX = touch?.clientX ?? gesture.lastX
    const endY = touch?.clientY ?? gesture.lastY
    const deltaX = endX - gesture.startX
    const deltaY = endY - gesture.startY
    const shouldOpen =
      gesture.intent === "horizontal" &&
      deltaX >= V2_MOBILE_SIDEBAR_OPEN_THRESHOLD &&
      deltaX > Math.abs(deltaY)
    sidebarTouchOpenGesture = null

    if (gesture.intent === "horizontal") event.preventDefault()
    if (shouldOpen) openSidebar()
  }

  const cancelSidebarTouchOpenGesture = (): void => {
    sidebarTouchOpenGesture = null
  }

  createEffect(() => {
    if (!isDesktop()) return
    clearSidebarCloseTimer()
    setSidebarOpen(false)
    setSidebarClosing(false)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    sidebarTouchOpenGesture = null
    sidebarReturnFocus = null
  })

  createEffect(() => {
    if (!rightSidebarOpen()) {
      return
    }

    const surface = mainSurface()
    if (surface === "files" || surface === "agent-tasks") {
      setRightSidebarOpen(false)
      return
    }

    if (isDesktop()) return

    // A desktop preview cannot simply disappear when the viewport crosses the
    // shell breakpoint. Keep the requested artifact intact and hand ownership
    // to the narrow layout's full Files surface.
    const pane = rightPaneTab()
    setRightSidebarOpen(false)
    if (pane === "agent-tasks") shellSurfaces.openAgentTasks()
    else shellSurfaces.openFiles()
  })

  // The global shortcuts that used to live in TopBar, which V2 deleted
  // when it retired the legacy shell (#2178). #2210 made every shortcut
  // user-editable from Settings and enumerates every shortcut there — so
  // without these, the Keyboard Shortcuts tab would list them as rebindable
  // while nothing on V2 listened for them. Switch model, Focus chat input, and
  // Switch workspace live on in SendMessage and GraphSwitcher.
  //
  // Registered here because V2Shell is what replaced TopBar: it is mounted for
  // the whole authenticated session, so these stay live on every surface.
  // Quick search stays available while typing so keyboard-first users can
  // switch agents from the composer. Pressing it again closes the palette.
  createHotkey(
    () => registerableKeyboardShortcut("quick-search"),
    () => {
      if (quickSearchOpen()) {
        dismissQuickSearch()
        return
      }
      openQuickSearch("keyboard_shortcut")
    },
    { ignoreInputs: false }
  )
  createHotkey(
    () => registerableKeyboardShortcut("search-chats"),
    () => {
      track("search", {
        action: "view",
        entry: "keyboard_shortcut",
        context: "chats",
      })
      openFocusedChatSearch()
    },
    { ignoreInputs: false }
  )
  createHotkey(
    () => registerableKeyboardShortcut("show-shortcuts"),
    () => shellModal.createOpenHandler(ModalId.keyboardShortcuts)(),
    { ignoreInputs: true }
  )
  createHotkey(
    () => registerableKeyboardShortcut("open-settings"),
    () => {
      track("settings", { action: "view", entry: "keyboard_shortcut" })
      shellSurfaces.openSettings()
    },
    { ignoreInputs: false }
  )
  createHotkey(
    () => registerableKeyboardShortcut("new-chat"),
    () => {
      track("threads", { action: "new_chat", entry: "keyboard_shortcut" })
      shellSurfaces.openNewChat()
    },
    { ignoreInputs: false }
  )
  onMount(() => {
    const modalRoot = document.getElementById("modal-root")
    const alreadyScoped = modalRoot?.classList.contains("v2-portal-scope")
    modalRoot?.classList.add("v2-portal-scope")

    const shell = shellRef
    shell?.addEventListener("touchstart", beginSidebarTouchOpenGesture, {
      passive: true,
    })
    shell?.addEventListener("touchmove", updateSidebarTouchOpenGesture, {
      passive: false,
    })
    shell?.addEventListener("touchend", finishSidebarTouchOpenGesture, {
      passive: false,
    })
    shell?.addEventListener("touchcancel", cancelSidebarTouchOpenGesture)
    onCleanup(() => {
      if (!alreadyScoped) modalRoot?.classList.remove("v2-portal-scope")
      shell?.removeEventListener("touchstart", beginSidebarTouchOpenGesture)
      shell?.removeEventListener("touchmove", updateSidebarTouchOpenGesture)
      shell?.removeEventListener("touchend", finishSidebarTouchOpenGesture)
      shell?.removeEventListener("touchcancel", cancelSidebarTouchOpenGesture)
    })
  })
  onCleanup(() => {
    clearSidebarCloseTimer()
    cancelPendingChatSearchFocus()
    sidebarTouchOpenGesture = null
    setRightSidebarOpen(false)
  })

  return (
    <V2ShellNavigationContext.Provider
      value={{
        openSidebar,
        sidebarOpen,
        openQuickSearch: () => openQuickSearch("sidebar"),
        openContactDetails: setContactSheetId,
        openContactSurface: setMobileContactSurfaceId,
        closeContactSurface: () => setMobileContactSurfaceId(null),
        contactContext,
        setContactContext,
      }}
    >
      <Show when={!isDesktop() && contactSheetId()}>
        {(contactId) => (
          <V2ContactSheet
            contactId={contactId()}
            onClose={() => setContactSheetId(null)}
          />
        )}
      </Show>
      <div
        ref={(element) => {
          shellRef = element
        }}
        class="v2-product-shell"
        classList={{
          "is-desktop-rail-only": isDesktop() && !desktopContextPaneVisible(),
          "is-desktop-sidebar-resizing": desktopSidebarResizing(),
          "is-mobile-sidebar-dragging": sidebarDragging(),
          "is-mobile-sidebar-open": sidebarOpen(),
        }}
        style={{
          "--v2-mobile-sidebar-drag-offset": `${sidebarDragOffset()}px`,
          ...(desktopSidebarTrackWidth() === null
            ? {}
            : {
                "--v2-desktop-sidebar-width": `${desktopSidebarTrackWidth()}px`,
              }),
        }}
        data-app-shell="v2"
      >
        <a
          href="#main-content"
          class="v2-skip-link"
          aria-hidden={sidebarMounted() ? "true" : undefined}
          tabindex={sidebarMounted() ? -1 : undefined}
        >
          Skip to main content
        </a>

        <div class="v2-shell-brand-wave" aria-hidden="true">
          <V2MobileSidebarWave />
        </div>

        <Show when={isDesktop()}>
          <aside
            ref={observeDesktopSidebarBounds}
            class="v2-desktop-sidebar"
            aria-label="Ditto navigation"
            data-sidebar-state={
              desktopContextPaneVisible() ? "expanded" : "collapsed"
            }
          >
            <V2DesktopSidebarBoundary
              collapsed={desktopSidebarCollapsed()}
              onToggle={toggleDesktopSidebar}
            />
            <Show when={desktopContextPaneVisible()}>
              <div
                class="v2-desktop-sidebar-resizer"
                data-testid="v2-desktop-sidebar-resizer"
                role="separator"
                aria-orientation="vertical"
                aria-label={t(msg("Resize sidebar"))}
                aria-controls="v2-desktop-context-pane"
                title={t(msg("Drag to resize sidebar. Double-click to reset."))}
                aria-valuemin={V2_DESKTOP_SIDEBAR_MIN_WIDTH}
                aria-valuemax={desktopSidebarMaxWidth(
                  desktopSidebarBounds().viewport
                )}
                aria-valuenow={desktopSidebarBounds().width}
                tabindex="0"
                onPointerDown={beginDesktopSidebarResize}
                onPointerMove={updateDesktopSidebarResize}
                onPointerUp={finishDesktopSidebarResize}
                onPointerCancel={finishDesktopSidebarResize}
                onLostPointerCapture={finishDesktopSidebarResize}
                onDblClick={resetDesktopSidebarWidth}
                onKeyDown={nudgeDesktopSidebarWidth}
              />
            </Show>
          </aside>
        </Show>

        <Show when={sidebarMounted()}>
          <V2MobileSidebar
            open={sidebarOpen()}
            onClose={closeSidebar}
            chatNavigationRequest={chatNavigationRequest()}
          />
        </Show>

        <div
          class="v2-shell-stage"
          style={{
            "grid-template-columns": desktopContextPaneOpen()
              ? "minmax(0, 1fr) clamp(360px, 42vw, 680px)"
              : undefined,
          }}
          aria-hidden={sidebarMounted() ? "true" : undefined}
          inert={sidebarMounted() ? true : undefined}
        >
          <V2ShellHeader
            isDesktop={isDesktop()}
            contactSurfaceOpen={!!mobileContactSurfaceId()}
            onBackToContact={setMobileContactSurfaceId}
            quickSearchOpen={quickSearchOpen()}
            onOpenQuickSearch={() => openQuickSearch("header")}
            onCloseQuickSearch={() => setQuickSearchOpen(false)}
            onDismissQuickSearch={dismissQuickSearch}
            loadOlderMessagesControl={
              mobileContactSurfaceId() ? null : props.loadOlderMessagesControl
            }
          />
          <main id="main-content" class="v2-main-content">
            {/* The boundary belongs INSIDE #main-content, not above it.
                Without one here the nearest boundary for everything in the
                shell was the app-wide AppSkeleton in FullApp, so a single cold
                query read anywhere below detached this <main> and remounted
                it — losing scroll position and input focus across every
                surface at once (AGENTS.md, "#main-content is never removed").
                Catching it here keeps the element itself mounted, so a
                suspension swaps the content instead of tearing down the shell.
                The per-surface boundaries inside ChatFeed still handle their
                own regions first; this only catches what escapes them. */}
            <div
              class="v2-shell-main-layer"
              aria-hidden={mobileContactSurfaceId() ? "true" : undefined}
              inert={mobileContactSurfaceId() ? true : undefined}
            >
              <Suspense fallback={<V2SurfaceSkeleton />}>
                {props.chatFeed}
              </Suspense>
            </div>
            <Show when={!isDesktop() && mobileContactSurfaceId()}>
              {(contactId) => (
                <section
                  class="v2-mobile-contact-surface"
                  aria-label={t(msg("Chat contact"))}
                  data-main-surface="chat-contact"
                >
                  <Suspense fallback={<V2SurfaceSkeleton />}>
                    <V2ChatContactsSidebar
                      detailContactId={contactId()}
                      detailsPresentation="surface"
                      onNavigate={() => setMobileContactSurfaceId(null)}
                    />
                  </Suspense>
                </section>
              )}
            </Show>
          </main>
          <Show when={desktopContextPaneOpen()}>
            <Suspense
              fallback={
                <aside
                  class="relative z-20 col-start-2 row-start-1 row-end-3 flex min-h-0 min-w-0 items-center justify-center overflow-hidden border-l border-border bg-background text-sm text-muted-foreground"
                  aria-label={t(msg("Context pane"))}
                  role="complementary"
                >
                  <T>Opening context…</T>
                </aside>
              }
            >
              <V2ContextRightPane />
            </Suspense>
          </Show>
        </div>

        <Show when={sidebarOpen()}>
          <button
            type="button"
            class="v2-sidebar-stage-dismiss"
            data-testid="v2-sidebar-stage-dismiss"
            aria-hidden="true"
            tabindex="-1"
            onClick={closeSidebar}
            onPointerDown={beginSidebarCloseGesture}
            onPointerMove={updateSidebarCloseGesture}
            onPointerUp={finishSidebarCloseGesture}
            onPointerCancel={finishSidebarCloseGesture}
          />
        </Show>
      </div>
      <V2FileSuggestionsReviewDialog />
    </V2ShellNavigationContext.Provider>
  )
}

function desktopShowsContextPane(): boolean {
  return true
}

function V2DesktopSidebarBoundary(props: {
  collapsed: boolean
  onToggle: () => void
}) {
  return (
    <Suspense
      fallback={
        <div class="v2-desktop-sidebar-layout" aria-busy="true">
          <div class="v2-desktop-global-rail" aria-hidden="true" />
          <Show when={desktopShowsContextPane() && !props.collapsed}>
            <div class="v2-desktop-context-pane">
              <div class="v2-desktop-context-header">
                <span>Loading…</span>
              </div>
            </div>
          </Show>
        </div>
      }
    >
      <V2DesktopSidebar collapsed={props.collapsed} onToggle={props.onToggle} />
    </Suspense>
  )
}

function V2DesktopSidebar(props: { collapsed: boolean; onToggle: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const identity = useV2ProfileIdentity()
  const settingsActive = () => mainSurface() === "settings"
  const contextTitle = (): string => {
    if (settingsActive()) return t(msg("Settings"))
    return t(
      {
        chats: msg("Chats"),
        files: msg("Folders"),
        friends: msg("Social"),
        temporary: msg("Temporary"),
      }[v2DestinationForSurface(mainSurface()) ?? "chats"]
    )
  }
  const contextDescription = (): string => {
    if (settingsActive()) return t(msg("Account and workspace"))
    return t(
      {
        chats: msg("Dittos & chats"),
        files: msg("Browse by folder"),
        friends: msg("People and shared context"),
        temporary: msg("Temporary conversations"),
      }[v2DestinationForSurface(mainSurface()) ?? "chats"]
    )
  }
  const showNewChat = (): boolean =>
    !settingsActive() && v2DestinationForSurface(mainSurface()) === "chats"

  return (
    <div class="v2-desktop-sidebar-layout">
      <div class="v2-desktop-global-rail">
        <div class="v2-desktop-rail-brand" aria-label="Ditto">
          <V2AppMark size={32} label="Ditto" />
        </div>
        <div class="v2-desktop-rail-toggle-slot">
          <button
            type="button"
            class="v2-desktop-sidebar-toggle"
            classList={{ "is-hidden": !desktopShowsContextPane() }}
            aria-label={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-controls="v2-desktop-context-pane"
            aria-expanded={!props.collapsed}
            aria-hidden={!desktopShowsContextPane() ? "true" : undefined}
            tabindex={!desktopShowsContextPane() ? -1 : undefined}
            disabled={!desktopShowsContextPane()}
            title={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={props.onToggle}
          >
            <V2Icon name="sidebar" />
          </button>
        </div>
        <nav aria-label="Primary navigation">
          <For
            each={V2_PRIMARY_DESTINATIONS.filter(
              (destination) => destination.id !== "temporary"
            )}
          >
            {(destination) => (
              <V2DestinationButton
                destination={destination.id}
                compact
                suppressSelection={settingsActive()}
              />
            )}
          </For>
        </nav>
        <div class="v2-desktop-rail-utilities">
          <button
            type="button"
            class="v2-desktop-rail-button"
            classList={{ "is-selected": settingsActive() }}
            aria-label={settingsActive() ? "Back to Chats" : "Settings"}
            aria-current={settingsActive() ? "page" : undefined}
            title={settingsActive() ? "Back to Chats" : "Settings"}
            onClick={() =>
              settingsActive()
                ? surfaces.openPrimary("chats")
                : surfaces.openSettings()
            }
          >
            <Show when={settingsActive()} fallback={<V2Icon name="sliders" />}>
              <V2Icon name="back" />
            </Show>
          </button>
          <button
            type="button"
            class="v2-desktop-profile-button"
            aria-label={`Open ${identity.name()} account settings`}
            title={identity.name()}
            onClick={() => surfaces.openSettings("general")}
          >
            <span aria-hidden="true">{identity.initials()}</span>
          </button>
        </div>
      </div>

      <Show when={desktopShowsContextPane() && !props.collapsed}>
        <section
          id="v2-desktop-context-pane"
          class="v2-desktop-context-pane"
          aria-label={`${contextTitle()} navigation`}
        >
          <header class="v2-desktop-context-header">
            <span>
              <strong>{contextTitle()}</strong>
              <small>{contextDescription()}</small>
            </span>
            <Show when={showNewChat()}>
              <V2ChatsSidebarMenu />
            </Show>
          </header>
          <div class="v2-desktop-context-scroll">
            <V2SidebarContext desktop />
          </div>
          <Show when={showNewChat()}>
            <div class="v2-desktop-context-footer">
              <V2CreateControl variant="sidebar" />
            </div>
          </Show>
        </section>
      </Show>
    </div>
  )
}

function V2ActivityIslandBoundary() {
  return (
    <Suspense
      fallback={
        <div
          class="v2-card-indicator-anchor v2-island-anchor is-resolving"
          data-island-presentation="resolving"
          aria-hidden="true"
        >
          <div class="v2-card-indicator-toggle" />
        </div>
      }
    >
      <V2ActivityIsland />
    </Suspense>
  )
}

function V2HeaderWorkspaceBoundary(props: {
  drawerOpen: boolean
  onDrawerOpenChange: (open: boolean) => void
}) {
  return (
    <Suspense
      fallback={<div class="v2-header-workspace-skeleton" aria-hidden="true" />}
    >
      <V2WorkspaceStrip
        compact
        presentation="header-drawer"
        drawerOpen={props.drawerOpen}
        onDrawerOpenChange={props.onDrawerOpenChange}
      />
    </Suspense>
  )
}

function V2ShellHeader(props: {
  isDesktop: boolean
  contactSurfaceOpen: boolean
  onBackToContact: (contactId: string) => void
  quickSearchOpen: boolean
  onOpenQuickSearch: () => void
  onCloseQuickSearch: () => void
  onDismissQuickSearch: () => void
  loadOlderMessagesControl?: LoadOlderMessagesControl | null
}) {
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const shellNavigation = useV2ShellNavigation()
  const activeKgID = useActiveGraphKgID()
  const activeContact = createMemo(() => {
    const pendingAgentId = pendingAgentThread()?.agentId
    if (
      props.isDesktop ||
      (mainSurface() !== "chat" &&
        !(mainSurface() === "new-chat" && pendingAgentId))
    )
      return undefined
    const id = activeThreadId() ?? "main"
    const hierarchy = buildV2SidebarHierarchy(
      sessions(),
      [],
      undefined,
      sidebarAgents(),
      activeKgID()
    )
    const contacts = [
      hierarchy.main,
      ...hierarchy.agentGroups,
      ...hierarchy.connectionGroups,
    ]
    const context = shellNavigation.contactContext?.()
    if (pendingAgentId) {
      return contacts.find(
        (contact) =>
          (pendingAgentId === "main" && contact.kind === "ditto") ||
          contact.agentId === pendingAgentId ||
          contact.resourceAgentId === pendingAgentId
      )
    }
    if (context?.threadId === id) {
      const selected = contacts.find(
        (contact) => contact.id === context.contactId
      )
      if (selected) return selected
    }
    return contacts.find(
      (contact) =>
        contact.mainThreadId === id ||
        contact.conversations.some((thread) => (thread.id ?? "main") === id)
    )
  })
  const [memoryDrawerOpen, setMemoryDrawerOpen] = createSignal(false)
  let headerRef: HTMLElement | undefined
  const headerSearchOpen = () => props.quickSearchOpen
  const isThread = () => mainSurface() === "chat"
  const showContactBack = () =>
    !props.contactSurfaceOpen &&
    (isThread() || (mainSurface() === "new-chat" && !!pendingAgentThread()))
  const activeSession = createMemo(() => {
    if (!isThread()) return null
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((entry) => entry.id === id) ?? null
  })
  const mobileConnectorSession = createMemo(() => {
    const session = activeSession()
    return !props.isDesktop &&
      session?.type === "external" &&
      session.metadata?.provider
      ? session
      : null
  })
  const headerTitle = createMemo(() => {
    const surface = mainSurface()
    if (surface !== "chat") {
      return {
        "agent-tasks": "Tasks",
        browser: "Browser",
        files: "Folders",
        friends: "Social",
        memories: "Memories",
        "new-chat": "Chats",
        temporary: "Temporary chat",
        settings: "Settings",
      }[surface]
    }

    const id = activeThreadId()
    if (!id) return "Chats"
    const session = activeSession()
    if (!session) return "Chat"
    // A connector thread can share its name with another in the same folder,
    // so the header takes the sidebar's disambiguated label — otherwise the row
    // you clicked and the title you land on disagree. Only connector threads
    // pay for the pass, and a unique title comes back unchanged.
    if (session.type === "external" && session.metadata?.provider) {
      return (
        disambiguateConnectorTitles(
          sessions().filter((entry) => entry.type === "external")
        ).get(id) ||
        session.title ||
        "Chat"
      )
    }
    return session.title || "Chat"
  })

  const historyControl = () =>
    props.loadOlderMessagesControl?.visible
      ? props.loadOlderMessagesControl
      : null
  const showWorkspaceInHeader = () =>
    !props.isDesktop ||
    mainSurface() === "chat" ||
    mainSurface() === "new-chat" ||
    mainSurface() === "files" ||
    mainSurface() === "agent-tasks"
  const visibleHistoryControl = () =>
    memoryDrawerOpen() || v2NotificationsPopoverOpen() ? null : historyControl()
  const headerDrawerLayout = () =>
    headerSearchOpen()
      ? "search"
      : v2NotificationsPopoverOpen()
        ? "notifications"
        : memoryDrawerOpen()
          ? "memory"
          : visibleHistoryControl()
            ? "history"
            : "idle"

  createEffect(() => {
    if (
      !showWorkspaceInHeader() ||
      headerSearchOpen() ||
      v2NotificationsPopoverOpen()
    ) {
      setMemoryDrawerOpen(false)
    }
    if (headerSearchOpen()) toggleV2NotificationsPopover(false)
  })

  // Keep query-backed header controls mounted while search owns the bar.
  // Removing their interaction temporarily also excludes them from Tab order.
  createEffect(() => {
    if (!headerSearchOpen() || !headerRef) return
    const controls = Array.from(headerRef.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        !child.matches(".v2-quick-search, [data-header-page-title]")
    )
    const previous = controls.map((element) => ({
      element,
      inert: element.inert,
      hidden: element.getAttribute("aria-hidden"),
    }))
    for (const { element } of previous) {
      element.inert = true
      element.setAttribute("aria-hidden", "true")
    }
    onCleanup(() => {
      for (const { element, inert, hidden } of previous) {
        element.inert = inert
        if (hidden === null) element.removeAttribute("aria-hidden")
        else element.setAttribute("aria-hidden", hidden)
      }
    })
  })

  return (
    <header
      ref={(element) => {
        headerRef = element
      }}
      class="v2-shell-header"
      classList={{ "is-search-open": headerSearchOpen() }}
      data-device={props.isDesktop ? "desktop" : "mobile"}
      data-mobile-thread-layout={
        mobileConnectorSession() ? "connector" : "standard"
      }
      data-history-layout={visibleHistoryControl() ? "history" : "idle"}
      data-header-drawer-layout={headerDrawerLayout()}
    >
      <Show
        when={!props.isDesktop}
        fallback={
          <>
            <h1 class="sr-only" data-header-page-title>
              {headerTitle()}
            </h1>
            <button
              type="button"
              class="v2-icon-action v2-header-search-trigger"
              aria-label="Search everything"
              title="Search everything"
              aria-expanded={headerSearchOpen()}
              onClick={props.onOpenQuickSearch}
            >
              <V2Icon name="search" />
            </button>
          </>
        }
      >
        <div class="v2-header-leading-actions">
          <div class="v2-header-navigation">
            <Show when={!props.isDesktop}>
              <V2ProfileMenu />
            </Show>
            <Show when={showContactBack() && activeContact()}>
              {(contact) => (
                <button
                  type="button"
                  class="v2-header-back"
                  aria-label={`Back to ${contact().name} chats`}
                  onClick={() => props.onBackToContact(contact().id)}
                >
                  <V2Icon name="back" />
                  <span class="v2-header-back-label">{contact().name}</span>
                </button>
              )}
            </Show>
          </div>
          <Show when={!showContactBack()}>
            <button
              type="button"
              class="v2-icon-action v2-header-search-trigger"
              aria-label="Search everything"
              title="Search everything"
              aria-expanded={headerSearchOpen()}
              onClick={props.onOpenQuickSearch}
            >
              <V2Icon name="search" />
            </button>
          </Show>
        </div>

        <h1 class="v2-header-title">{headerTitle()}</h1>
      </Show>
      <Show when={showWorkspaceInHeader()}>
        <V2HeaderWorkspaceBoundary
          drawerOpen={memoryDrawerOpen()}
          onDrawerOpenChange={(open) => {
            if (open) toggleV2NotificationsPopover(false)
            setMemoryDrawerOpen(open)
          }}
        />
      </Show>
      <V2ActivityIslandBoundary />

      <div
        class="v2-header-history-deck"
        aria-hidden={visibleHistoryControl() ? undefined : "true"}
      >
        <div
          class="v2-header-history-panel"
          data-active={visibleHistoryControl() ? "true" : "false"}
        >
          <button
            type="button"
            data-testid="header-load-older-messages"
            class="chat-history-pill v2-header-history-chip"
            aria-label={
              visibleHistoryControl()?.isLoading
                ? "Loading older messages"
                : (visibleHistoryControl()?.label ?? "Load older messages")
            }
            aria-describedby="header-load-older-messages-description"
            tabIndex={visibleHistoryControl() ? 0 : -1}
            disabled={
              !visibleHistoryControl() || visibleHistoryControl()?.isLoading
            }
            onClick={() => visibleHistoryControl()?.activate()}
          >
            <Show
              when={visibleHistoryControl()?.isLoading}
              fallback={
                <>
                  <ChevronUp size={16} aria-hidden="true" />
                  <span>Load older messages</span>
                </>
              }
            >
              <Loader2 size={16} class="animate-spin" aria-hidden="true" />
              <span>Loading older messages</span>
            </Show>
            <span id="header-load-older-messages-description" class="sr-only">
              {visibleHistoryControl()?.description}
            </span>
          </button>
        </div>
      </div>
      <Suspense
        fallback={
          <Show when={headerSearchOpen()}>
            <div class="v2-quick-search is-header" aria-busy="true">
              <div class="v2-quick-search-panel">
                <div class="v2-quick-search-header">
                  <label class="v2-search-field v2-quick-search-field">
                    <V2Icon name="search" />
                    <input
                      disabled
                      aria-label="Loading search"
                      placeholder="Search Ditto…"
                    />
                  </label>
                  <button
                    type="button"
                    class="v2-icon-action v2-quick-search-close"
                    aria-label="Close search"
                    onClick={props.onDismissQuickSearch}
                  >
                    <V2Icon name="close" />
                  </button>
                </div>
              </div>
            </div>
          </Show>
        }
      >
        <QuickSearch
          presentation="header"
          isOpen={headerSearchOpen()}
          onClose={props.onCloseQuickSearch}
          onDismiss={props.onDismissQuickSearch}
        />
      </Suspense>
    </header>
  )
}
function V2MobileSidebar(props: {
  onClose: () => void
  open: boolean
  chatNavigationRequest?: MobileChatNavigationRequest
}) {
  const t = useT()
  let panelRef: HTMLDivElement | undefined
  onMount(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      onClose: props.onClose,
    })
    onCleanup(release)
  })

  return (
    <div
      class="v2-sidebar-overlay v2-portal-scope is-global-sidebar"
      classList={{ "is-closing": !props.open }}
    >
      <div
        ref={(element) => {
          panelRef = element
        }}
        id="v2-mobile-sidebar"
        class="v2-mobile-sidebar is-app-menu"
        role="dialog"
        aria-modal="true"
        data-modal-root="true"
        data-modal-z-index="120"
        data-sidebar-state="app-menu"
        aria-label={t(msg("App menu"))}
        tabindex="-1"
      >
        <V2MobileSidebarWave />
        <V2MobileAppMenu
          onClose={props.onClose}
          chatNavigationRequest={props.chatNavigationRequest}
        />
      </div>
    </div>
  )
}
