import { activeBotFor, isBotMainThread } from "./v2ActiveBot"
import V2AgentAvatar from "./V2AgentAvatar"
import { initializeDesktopChatSync } from "@/desktop/chat-sync"
import { localHeaderSession } from "@/desktop/local-chat-state"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { setTopDrawerHeaderBusy } from "@/lib/topDrawer"
import QuickSearch from "@/components/QuickSearch"
import type { LoadOlderMessagesControl } from "@/components/ChatFeed"
import V2ActivityIsland from "@/components/v2/V2ActivityIsland"
import {
  toggleV2NotificationsPopover,
  v2NotificationsPopoverOpen,
} from "@/components/v2/v2Notifications"
import { ChevronUp, Loader2 } from "@/components/v2/V2AppIcons"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2GroupMeAvatar } from "./V2GroupMeAvatar"
import V2MobileAppMenu from "@/components/v2/V2MobileAppMenu"
import V2SurfaceSkeleton from "@/components/v2/V2SurfaceSkeleton"
import V2StudioSidebar from "./V2StudioSidebar"
import V2Launcher from "./V2Launcher"
import V2StudioHeaderCard from "./V2StudioHeaderCard"
import V2SettingsHeaderSwitcher from "./V2SettingsHeaderSwitcher"
import type { NavigationSpace } from "@/lib/navigationSpaces"
import {
  useV2ShellNavigation,
  V2ShellNavigationContext,
} from "@/components/v2/V2ShellNavigationContext"
import V2FileSuggestionsReviewDialog from "@/components/v2/V2FileSuggestionsReviewDialog"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  agentTasksView,
  mainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { createHotkey } from "@/lib/hotkeys"
import { ModalId, useModal } from "@/hooks/useModal"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { installNativeKeyboardMotion } from "@/lib/nativeKeyboardMotion"
import { track } from "@/lib/analytics"
import { LiveModeHeaderButton } from "@/components/live/LiveModeDock"
import {
  captureChatScrollState,
  restoreChatScrollState,
} from "@/lib/chat-scroll"
import { useThreads } from "@/hooks/useThreads"
import { v2ChatHeaderTitle } from "./v2ChatHeaderTitle"
import {
  closeV2ContextPane,
  toggleV2ContextPane,
} from "./v2ContextPaneNavigation"
import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import { useV2FilesDirectory } from "./V2FilesDirectory"
import {
  rightSidebarOpen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { msg, T, useT } from "@/i18n"
import {
  activateModalFocusTrap,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { V2_DESKTOP_MEDIA_QUERY, v2PanelShowsChats } from "@/lib/v2Shell"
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
import "./V2StudioTheme.css"
import "./V2StudioShell.css"
import type { JSX } from "@solidjs/web"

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
  // `null` keeps the approved 248px sidebar default; a
  // number pins the grid track to the width the user dragged to.
  const [desktopSidebarWidth, setDesktopSidebarWidth] = createSignal<
    number | null
  >(loadDesktopSidebarWidth())
  const [desktopSidebarResizing, setDesktopSidebarResizing] =
    createSignal(false)
  const [sidebarOpen, setSidebarOpen] = createSignal(false)
  const [contactContext, setContactContext] = createSignal<{
    contactId: string
    threadId: string
  } | null>(null)
  const [sidebarClosing, setSidebarClosing] = createSignal(false)
  const [sidebarDragging, setSidebarDragging] = createSignal(false)
  const [sidebarDragOffset, setSidebarDragOffset] = createSignal(0)
  const { user } = useAuth()
  initializeDesktopChatSync(user)
  const activeKgID = useActiveGraphKgID()
  createEffect(
    () => [user()?.uid, activeKgID(), isDesktop()] as const,
    () => {
      setContactContext(null)
    }
  )
  const shellSurfaces = useSurfaceCoordinator()
  const shellModal = useModal()
  // Search shares the persistent header on every viewport.
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchChatsOnly, setQuickSearchChatsOnly] = createSignal(false)
  const openQuickSearch = (
    entry: "keyboard_shortcut" | "sidebar" | "header",
    chatsOnly = false
  ): void => {
    if (
      rightSidebarOpen() &&
      deferSurfaceLeave(() => openQuickSearch(entry, chatsOnly))
    )
      return
    setRightSidebarOpen(false)
    track("search", {
      action: "view",
      entry,
      ...(chatsOnly ? { context: "chats" } : {}),
    })
    setQuickSearchChatsOnly(chatsOnly)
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
    // Commit the drawer handoff and mount the input before the gesture ends.
    flush()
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
      // Desktop: the panel's search button, or the top-bar sidebar toggle
      // while the panel is folded (its search button is then hidden).
      const trigger = shellRef?.querySelector<HTMLButtonElement>(
        isDesktop()
          ? desktopContextPaneVisible()
            ? ".v2-studio-panel-search"
            : ".v2-shell-sidebar-toggle"
          : ".v2-studio-header-leading .v2-studio-icon-button"
      )
      trigger?.focus({ preventScroll: true })
      restoreFocusAfterModalClose(trigger)
    })
  }
  let sidebarCloseTimer: ReturnType<typeof setTimeout> | undefined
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
    if (isDesktop()) {
      if (desktopSidebarCollapsed()) {
        setDesktopSidebarCollapsed(false)
        persistDesktopSidebarCollapsed(false)
      }
      queueMicrotask(() => {
        const target = shellRef?.querySelector<HTMLElement>(
          `#studio-settings-tab-${settingsSurfaceTab()}`
        )
        target?.focus({ preventScroll: true })
      })
      return
    }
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
  const closeSidebar = (): void => {
    if (!sidebarOpen()) return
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
  // Context belongs to the conversation, including an editor opened from it.
  // Surface coordinator leave guards run before any destination change.
  const conversationSurface = (): boolean =>
    ["chat", "new-chat", "temporary"].includes(mainSurface())
  let previewOwnerUserID = user()?.uid ?? null

  createEffect(
    () => user()?.uid ?? null,
    (nextUserID) => {
      if (nextUserID === previewOwnerUserID) return
      previewOwnerUserID = nextUserID
      setRightSidebarOpen(false)
    }
  )
  const desktopContextPaneVisible = (): boolean =>
    desktopShowsContextPane() && !desktopSidebarCollapsed()
  const desktopSidebarHasChatHistory = (): boolean =>
    v2PanelShowsChats(mainSurface())
  const desktopSidebarCanResize = (): boolean =>
    desktopContextPaneVisible() && desktopSidebarHasChatHistory()
  const toggleDesktopSidebar = (): void => {
    const collapsed = !desktopSidebarCollapsed()
    const container = shellRef?.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    const snapshot = container ? captureChatScrollState(container) : null
    setDesktopSidebarCollapsed(collapsed)
    persistDesktopSidebarCollapsed(collapsed)
    queueMicrotask(() => {
      if (collapsed !== desktopSidebarCollapsed()) return
      if (container?.isConnected && snapshot)
        restoreChatScrollState(snapshot, { container })
      // The toggle does not move, so focus simply stays on it.
      shellRef
        ?.querySelector<HTMLButtonElement>(".v2-shell-sidebar-toggle")
        ?.focus({ preventScroll: true })
    })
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

  // The sidebar mounts under <Show when={isDesktop()}>, so it can appear (or
  // be replaced) long after this component settles. Observe whichever element
  // the ref last delivered; the effect re-runs and cleans up per element.
  const [desktopSidebarElement, setDesktopSidebarElement] =
    createSignal<HTMLElement>()
  const observeDesktopSidebarBounds = (element: HTMLElement): void => {
    desktopSidebarRef = element
    // A ref callback runs during insertion, an owned scope: defer the write.
    queueMicrotask(() => setDesktopSidebarElement(element))
  }
  createEffect(desktopSidebarElement, (element) => {
    if (!element) return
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
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", sync)
      if (desktopSidebarRef === element) desktopSidebarRef = undefined
    }
  })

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
  createEffect(
    () => isDesktop() && desktopSidebarCanResize(),
    (canResize) => {
      if (!canResize) finishDesktopSidebarResize()
    }
  )

  // Re-clamping here rather than rewriting storage means shrinking the window
  // borrows width from the panel without discarding the user's preference —
  // widening it again restores the width they chose.
  const desktopSidebarTrackWidth = createMemo(() => {
    // Navigation-only screens use a compact width without overwriting the
    // user's chat-history width, which returns when they open Chats again.
    if (!desktopSidebarHasChatHistory()) return V2_DESKTOP_SIDEBAR_MIN_WIDTH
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

  const openFocusedChatSearch = (): void => {
    // The persistent header owns search on every viewport. Keeping the current
    // surface untouched preserves the selected transcript and unsent draft.
    openQuickSearch("keyboard_shortcut", true)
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

  createEffect(isDesktop, (desktop) => {
    if (!desktop) return
    clearSidebarCloseTimer()
    setSidebarOpen(false)
    setSidebarClosing(false)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    sidebarTouchOpenGesture = null
    sidebarReturnFocus = null
  })

  createEffect(
    () => rightSidebarOpen() && !conversationSurface(),
    (shouldClose) => {
      if (shouldClose) setRightSidebarOpen(false)
    }
  )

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
  onSettled(() => {
    const disposeKeyboardMotion = isNativePlatform()
      ? installNativeKeyboardMotion()
      : undefined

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
    return () => {
      disposeKeyboardMotion?.()
      if (!alreadyScoped) modalRoot?.classList.remove("v2-portal-scope")
      shell?.removeEventListener("touchstart", beginSidebarTouchOpenGesture)
      shell?.removeEventListener("touchmove", updateSidebarTouchOpenGesture)
      shell?.removeEventListener("touchend", finishSidebarTouchOpenGesture)
      shell?.removeEventListener("touchcancel", cancelSidebarTouchOpenGesture)
    }
  })
  onCleanup(() => {
    clearSidebarCloseTimer()
    sidebarTouchOpenGesture = null
    setRightSidebarOpen(false)
  })

  return (
    <V2ShellNavigationContext
      value={{
        openSidebar,
        sidebarOpen,
        openQuickSearch: () => openQuickSearch("sidebar"),
        contactContext,
        setContactContext,
      }}
    >
      <div
        ref={(element) => {
          shellRef = element
        }}
        class={[
          "v2-product-shell v2-studio-shell",
          {
            "is-desktop-rail-only": isDesktop() && !desktopContextPaneVisible(),
            "is-desktop-sidebar-resizing": desktopSidebarResizing(),
            "is-mobile-sidebar-dragging": sidebarDragging(),
            "is-mobile-sidebar-open": sidebarOpen(),
          },
        ]}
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
            <Show when={desktopSidebarCanResize()}>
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

        <Show when={isDesktop()}>
          {/* Codex/ChatGPT desktop: the sidebar button lives in the top bar
              and never moves. It folds the whole pane (there is no icon
              rail, DITTO-1753). While folded, New chat and the launcher sit
              beside it, so chatting and every tool stay one click away. */}
          <div class="v2-shell-sidebar-controls">
            <button
              type="button"
              class="v2-studio-icon-button v2-shell-sidebar-toggle"
              aria-label={
                desktopSidebarCollapsed()
                  ? t(msg("Expand sidebar"))
                  : t(msg("Collapse sidebar"))
              }
              title={
                desktopSidebarCollapsed()
                  ? t(msg("Expand sidebar"))
                  : t(msg("Collapse sidebar"))
              }
              aria-expanded={!desktopSidebarCollapsed() ? "true" : "false"}
              aria-controls="v2-desktop-context-pane"
              onClick={toggleDesktopSidebar}
            >
              <V2Icon name="sidebar" />
            </button>
            <Show when={desktopSidebarCollapsed()}>
              <button
                type="button"
                class="v2-studio-icon-button v2-shell-sidebar-new-chat"
                aria-label={t(msg("New chat"))}
                title={t(msg("New chat"))}
                onClick={() => shellSurfaces.openNewChat()}
              >
                <V2Icon name="chat-plus" />
              </button>
              {/* Library, Code and Customize stay one click away while the
                  pane is folded: there is no icon rail any more. */}
              <V2Launcher placement="bottom-start" />
            </Show>
          </div>
        </Show>

        <Show when={sidebarMounted()}>
          <V2MobileSidebar open={sidebarOpen()} onClose={closeSidebar} />
        </Show>

        <div
          class="v2-shell-stage"
          aria-hidden={sidebarMounted() ? "true" : undefined}
          inert={sidebarMounted() ? true : undefined}
        >
          <V2ShellHeader
            isDesktop={isDesktop()}
            showSidebarTrigger={!isDesktop()}
            onToggleDesktopSidebar={toggleDesktopSidebar}
            quickSearchOpen={quickSearchOpen()}
            quickSearchChatsOnly={quickSearchChatsOnly()}
            onOpenQuickSearch={() => openQuickSearch("header")}
            onCloseQuickSearch={() => setQuickSearchOpen(false)}
            onDismissQuickSearch={dismissQuickSearch}
            loadOlderMessagesControl={props.loadOlderMessagesControl}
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
            <div class="v2-shell-main-layer">
              <Loading fallback={<V2SurfaceSkeleton />}>
                {props.chatFeed}
              </Loading>
            </div>
          </main>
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
            onLostPointerCapture={finishSidebarCloseGesture}
          />
        </Show>
      </div>
      <V2FileSuggestionsReviewDialog />
    </V2ShellNavigationContext>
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
    <Loading fallback={<div class="v2-studio-sidebar" aria-busy="true" />}>
      <V2StudioSidebar collapsed={props.collapsed} onToggle={props.onToggle} />
    </Loading>
  )
}

function V2ActivityIslandBoundary() {
  return (
    <Loading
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
    </Loading>
  )
}

function V2HeaderWorkspaceBoundary(props: {
  drawerOpen: boolean
  onDrawerOpenChange: (open: boolean) => void
}) {
  return (
    <Loading
      fallback={<div class="v2-header-workspace-skeleton" aria-hidden="true" />}
    >
      <V2WorkspaceStrip
        compact
        presentation="header-drawer"
        drawerOpen={props.drawerOpen}
        onDrawerOpenChange={props.onDrawerOpenChange}
      />
    </Loading>
  )
}

function V2ShellHeader(props: {
  isDesktop: boolean
  showSidebarTrigger: boolean
  onToggleDesktopSidebar: () => void
  quickSearchOpen: boolean
  quickSearchChatsOnly: boolean
  onOpenQuickSearch: () => void
  onCloseQuickSearch: () => void
  onDismissQuickSearch: () => void
  loadOlderMessagesControl?: LoadOlderMessagesControl | null
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const directory = useV2FilesDirectory()
  const shellNavigation = useV2ShellNavigation()
  const activeKgID = useActiveGraphKgID()
  const [memoryDrawerOpen, setMemoryDrawerOpen] = createSignal(false)
  let headerRef: HTMLElement | undefined
  const headerSearchOpen = () => props.quickSearchOpen
  const isThread = () => mainSurface() === "chat"
  const chatComposerSurface = () =>
    ["chat", "new-chat", "temporary"].includes(mainSurface())
  const temporaryActive = () => mainSurface() === "temporary"
  const contextDrawerOpen = () =>
    ["chat", "new-chat", "temporary"].includes(mainSurface()) &&
    rightSidebarOpen()
  const [contextMounted, setContextMounted] = createSignal(contextDrawerOpen())
  let contextPanel: HTMLElement | undefined
  let contextTrigger: HTMLButtonElement | undefined
  let contextCloseTimer: ReturnType<typeof setTimeout> | undefined
  let contextReturnFocus: HTMLElement | null = null
  const clearContextCloseTimer = () => {
    if (contextCloseTimer !== undefined) clearTimeout(contextCloseTimer)
    contextCloseTimer = undefined
  }
  const closeContextDrawer = () => closeV2ContextPane(directory.showList)
  const switchFromContext = (open: () => void) => {
    runAfterSurfaceLeave(() => {
      setRightSidebarOpen(false)
      open()
    })
  }
  createEffect(contextDrawerOpen, (open) => {
    clearContextCloseTimer()
    if (open) {
      contextReturnFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      setMemoryDrawerOpen(false)
      toggleV2NotificationsPopover(false)
      props.onCloseQuickSearch()
      setContextMounted(true)
      queueMicrotask(() => {
        if (contextDrawerOpen()) contextPanel?.focus({ preventScroll: true })
      })
    } else {
      const hadFocus = contextPanel?.contains(document.activeElement)
      queueMicrotask(() => {
        if (
          !hadFocus ||
          contextDrawerOpen() ||
          headerSearchOpen() ||
          memoryDrawerOpen() ||
          v2NotificationsPopoverOpen()
        )
          return
        if (
          document.activeElement !== document.body &&
          !contextPanel?.contains(document.activeElement)
        )
          return
        const target = contextTrigger?.isConnected
          ? contextTrigger
          : contextReturnFocus
        if (target?.isConnected) target.focus({ preventScroll: true })
      })
      if (!interfaceSpatialMotionAllowed()) setContextMounted(false)
      else
        contextCloseTimer = setTimeout(() => {
          if (!contextDrawerOpen()) setContextMounted(false)
        }, 260)
    }
  })
  createEffect(contextDrawerOpen, (open) => {
    if (!open) return
    // Menus render in a portal. Follow their labelled trigger back to this
    // drawer so formatting and file actions do not count as leaving it.
    const ownsMenu = (target: Element) => {
      const menu = target.closest("[role='menu'], [role='listbox']")
      return (menu?.getAttribute("aria-labelledby")?.split(/\s+/) ?? []).some(
        (id) => contextPanel?.contains(document.getElementById(id))
      )
    }
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (
        !(target instanceof Element) ||
        contextPanel?.contains(target) ||
        ownsMenu(target) ||
        contextTrigger?.contains(target)
      )
        return
      // Header controls switch drawers as one transaction on click.
      if (
        target.closest(
          ".v2-shell-header, [role='dialog'], [role='alertdialog'], [data-modal-root]"
        )
      )
        return
      closeContextDrawer()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return
      if (
        event.target instanceof Element &&
        (ownsMenu(event.target) ||
          event.target.closest(
            "[role='dialog'], [role='alertdialog'], [data-modal-root]"
          ))
      )
        return
      event.preventDefault()
      closeContextDrawer()
    }
    const leaveFocus = (event: FocusEvent) => {
      const target = event.target
      if (
        !(target instanceof Element) ||
        contextPanel?.contains(target) ||
        ownsMenu(target) ||
        headerRef?.contains(target)
      )
        return
      if (
        target.closest(
          "[role='dialog'], [role='alertdialog'], [data-modal-root]"
        )
      )
        return
      closeContextDrawer()
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    document.addEventListener("focusin", leaveFocus)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", escape)
      document.removeEventListener("focusin", leaveFocus)
    }
  })
  createEffect(v2NotificationsPopoverOpen, (open) => {
    if (!open || !contextDrawerOpen()) return
    // Keep a dirty file editor mounted until its existing leave guard agrees.
    toggleV2NotificationsPopover(false)
    switchFromContext(() => toggleV2NotificationsPopover(true))
  })
  onCleanup(clearContextCloseTimer)
  const activeSession = createMemo(() => {
    if (!isThread()) return null
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((entry) => entry.id === id) ?? null
  })
  const connectorSession = createMemo(() => {
    if (localHeaderSession()) return localHeaderSession()
    const session = activeSession()
    return session?.type === "external" && session.metadata?.provider
      ? session
      : null
  })
  // A connector chat is named by its own room or contact, not the bridge bot
  // that carries it ("Telegram"); only Ditto's own bots lead the header.
  const activeBot = createMemo(() =>
    isThread() && !connectorSession()
      ? activeBotFor(activeThreadId(), sessions(), sidebarAgents())
      : undefined
  )
  const headerTitle = createMemo(() => {
    if (localHeaderSession()) return localHeaderSession()!.title
    const surface = mainSurface()
    if (surface === "agent-tasks" && agentTasksView() === "code") return "Code"
    if (surface !== "chat") {
      return {
        "agent-tasks": "Tasks",
        browser: "Browser",
        files: "Library",
        studio: "Studio",
        friends: "Friends",
        memories: "Memories",
        "new-chat": "Chats",
        temporary: "Temporary chat",
        // Desktop renders V2SettingsHeaderSwitcher for these three instead.
        settings: "Settings",
        ai: "Agents & AI",
        connections: "Connections",
        archived: "Archive",
      }[surface]
    }

    const threadTitle = v2ChatHeaderTitle(
      activeThreadId(),
      sessions(),
      sidebarAgents(),
      activeKgID()
    )
    // Name the bot first, as Grok Bot does; a side thread adds its title.
    const bot = activeBot()
    const id = activeThreadId()
    // A knowledge graph's own title wins while one is active.
    if (!bot || !id || activeKgID()) return threadTitle
    return isBotMainThread(bot, id) || threadTitle === bot.name
      ? bot.name
      : `${bot.name} · ${threadTitle}`
  })

  // Settings and Customize name their section in the bar, as its switcher.
  const configurationSpace = (): NavigationSpace | null => {
    const surface = mainSurface()
    return surface === "settings" ||
      surface === "ai" ||
      surface === "connections"
      ? surface
      : null
  }

  const historyControl = () =>
    props.loadOlderMessagesControl?.visible
      ? props.loadOlderMessagesControl
      : null
  const showWorkspaceInHeader = () => true
  const visibleHistoryControl = () =>
    memoryDrawerOpen() || v2NotificationsPopoverOpen() || contextDrawerOpen()
      ? null
      : historyControl()
  createEffect(
    () => headerSearchOpen() || memoryDrawerOpen() || contextDrawerOpen(),
    (busy) => {
      setTopDrawerHeaderBusy(busy)
    }
  )
  onCleanup(() => setTopDrawerHeaderBusy(false))
  const headerDrawerLayout = () =>
    headerSearchOpen()
      ? "search"
      : v2NotificationsPopoverOpen()
        ? "notifications"
        : memoryDrawerOpen()
          ? "memory"
          : contextDrawerOpen()
            ? "context"
            : visibleHistoryControl()
              ? "history"
              : "idle"

  createEffect(
    () =>
      [
        showWorkspaceInHeader(),
        headerSearchOpen(),
        v2NotificationsPopoverOpen(),
      ] as const,
    ([showWorkspace, searchOpen, notificationsOpen]) => {
      if (!showWorkspace || searchOpen || notificationsOpen)
        setMemoryDrawerOpen(false)
      if (searchOpen) toggleV2NotificationsPopover(false)
    }
  )

  // Keep query-backed header controls mounted while search owns the bar.
  // Removing their interaction temporarily also excludes them from Tab order.
  createEffect(headerSearchOpen, (searchOpen) => {
    if (!searchOpen || !headerRef) return
    const controls = Array.from(headerRef.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        !child.matches(
          ".v2-quick-search, .v2-header-context-drawer, [data-header-page-title]"
        )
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
    return () => {
      for (const { element, inert, hidden } of previous) {
        element.inert = inert
        if (hidden === null) element.removeAttribute("aria-hidden")
        else element.setAttribute("aria-hidden", hidden)
      }
    }
  })

  return (
    <header
      ref={(element) => {
        headerRef = element
      }}
      class={["v2-shell-header", { "is-search-open": headerSearchOpen() }]}
      data-device={props.isDesktop ? "desktop" : "mobile"}
      data-mobile-thread-layout={
        !props.isDesktop && connectorSession() ? "connector" : "standard"
      }
      data-history-layout={visibleHistoryControl() ? "history" : "idle"}
      data-header-drawer-layout={headerDrawerLayout()}
    >
      <V2StudioHeaderCard />
      <div class="v2-studio-header-leading">
        <Show
          when={
            props.isDesktop &&
            mainSurface() === "settings" &&
            settingsSurfaceTab() !== "general"
          }
        >
          <button
            type="button"
            class="v2-studio-icon-button v2-studio-back"
            aria-label={t(msg("Back to Account"))}
            onClick={() => surfaces.openSettings("general")}
          >
            <V2Icon name="back" />
          </button>
        </Show>
        <Show when={props.showSidebarTrigger}>
          <button
            type="button"
            class="v2-studio-icon-button"
            aria-label={props.isDesktop ? "Expand sidebar" : "Open app menu"}
            aria-haspopup={props.isDesktop ? undefined : "dialog"}
            aria-expanded={
              (props.isDesktop ? false : shellNavigation.sidebarOpen())
                ? "true"
                : "false"
            }
            aria-controls={
              props.isDesktop ? "v2-desktop-context-pane" : "v2-mobile-sidebar"
            }
            onClick={(event) =>
              props.isDesktop
                ? props.onToggleDesktopSidebar()
                : shellNavigation.openSidebar(event.currentTarget)
            }
          >
            <V2Icon name="sidebar" />
          </button>
        </Show>
        <div class="v2-studio-breadcrumbs">
          <h1 data-header-page-title>
            <Show when={isThread() || localHeaderSession()}>
              <span class="v2-studio-chat-logo" aria-hidden="true">
                <Show
                  when={connectorSession()}
                  fallback={
                    <Show when={activeBot()} fallback={<V2AppMark size={24} />}>
                      {(bot) => <V2AgentAvatar agent={bot()} size={24} />}
                    </Show>
                  }
                >
                  {(session) => (
                    <Show
                      when={
                        session().metadata?.provider?.toLowerCase() ===
                        "groupme"
                      }
                      fallback={
                        <ConnectorLogo
                          logoKey={session().metadata?.logoKey}
                          provider={session().metadata?.provider}
                          size={24}
                        />
                      }
                    >
                      <V2GroupMeAvatar
                        source={session().metadata?.avatarUrl}
                        title={session().title ?? "GroupMe"}
                      />
                    </Show>
                  )}
                </Show>
              </span>
            </Show>
            <Show
              when={props.isDesktop && configurationSpace()}
              fallback={
                <>
                  <span class="v2-studio-header-title">{headerTitle()}</span>
                  <Show when={localHeaderSession()}>
                    <span class="ditto-local-badge">Local</span>
                  </Show>
                </>
              }
            >
              {(space) => (
                <V2SettingsHeaderSwitcher
                  space={space()}
                  activeTab={settingsSurfaceTab()}
                />
              )}
            </Show>
          </h1>
        </div>
      </div>
      <button
        type="button"
        class="v2-studio-icon-button v2-header-search-trigger"
        aria-label="Search Ditto"
        title="Search Ditto"
        aria-expanded={headerSearchOpen() ? "true" : "false"}
        onClick={props.onOpenQuickSearch}
      >
        <V2Icon name="search" />
      </button>
      {/* Temporary chat is a header toggle (ChatGPT convention), so the
        composer's slot beside Send can hold Live mode. Pressed while the
        Temporary Chats surface is open; pressing it again returns to Chats. */}
      <Show when={chatComposerSurface()}>
        <button
          type="button"
          class="v2-studio-icon-button v2-header-temporary-toggle"
          data-testid="header-temporary-chat"
          aria-label={t(msg("Temporary chat"))}
          title={t(msg("Temporary chat. Not saved to memory."))}
          aria-pressed={temporaryActive() ? "true" : "false"}
          data-active={temporaryActive() ? "true" : undefined}
          onClick={() => {
            if (temporaryActive()) {
              track("temporary_chat", { action: "close", entry: "header" })
              surfaces.openNewChat()
              return
            }
            track("temporary_chat", { action: "view", entry: "header" })
            surfaces.openTemporaryChats({ focus: true })
          }}
        >
          <V2Icon name="temporary-chat" />
        </button>
      </Show>
      {/* Surfaces without a composer start live mode from here. */}
      <LiveModeHeaderButton class="v2-studio-icon-button v2-header-live-button" />
      <Show when={showWorkspaceInHeader()}>
        <V2HeaderWorkspaceBoundary
          drawerOpen={memoryDrawerOpen()}
          onDrawerOpenChange={(open) => {
            if (open && contextDrawerOpen()) {
              switchFromContext(() => {
                toggleV2NotificationsPopover(false)
                setMemoryDrawerOpen(true)
              })
              return
            }
            if (open) toggleV2NotificationsPopover(false)
            setMemoryDrawerOpen(open)
          }}
        />
      </Show>
      <V2ActivityIslandBoundary />
      <Show when={isThread()}>
        <button
          type="button"
          ref={(element) => {
            contextTrigger = element
          }}
          class="v2-studio-icon-button v2-studio-context-toggle"
          aria-label={
            rightSidebarOpen() ? "Hide chat details" : "Show chat details"
          }
          title="Chat details"
          aria-expanded={rightSidebarOpen() ? "true" : "false"}
          aria-controls="v2-context-right-pane"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            toggleV2ContextPane(directory.showList)
          }}
        >
          <V2Icon name="info" />
        </button>
      </Show>
      <Show when={contextMounted()}>
        <section
          ref={(element) => {
            contextPanel = element
          }}
          id="v2-context-right-pane"
          class="v2-header-context-drawer"
          role="region"
          aria-label="Chat details"
          tabindex="-1"
          data-active={contextDrawerOpen() ? "true" : "false"}
          inert={!contextDrawerOpen()}
          aria-hidden={contextDrawerOpen() ? undefined : "true"}
        >
          <Loading
            fallback={
              <div class="v2-header-context-loading" role="status">
                <T>Loading chat details…</T>
              </div>
            }
          >
            <V2ContextRightPane headerDrawer />
          </Loading>
        </section>
      </Show>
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
            tabindex={visibleHistoryControl() ? 0 : -1}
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
      <Loading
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
          sections={props.quickSearchChatsOnly ? ["agents"] : undefined}
          showAgentsWhenEmpty={props.quickSearchChatsOnly}
          placeholder={props.quickSearchChatsOnly ? "Search chats…" : undefined}
          onClose={props.onCloseQuickSearch}
          onDismiss={props.onDismissQuickSearch}
        />
      </Loading>
    </header>
  )
}
function V2MobileSidebar(props: { onClose: () => void; open: boolean }) {
  const t = useT()
  let panelRef: HTMLDivElement | undefined
  onSettled(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      // Before the first pointer interaction, WebKit can treat automatic logo
      // focus as keyboard focus. Enter the dialog without selecting an action;
      // Tab still reaches the logo and keeps its normal focus indicator.
      initialFocusTarget: panelRef,
      onClose: props.onClose,
    })
    return release
  })

  return (
    <div
      class={[
        "v2-sidebar-overlay v2-portal-scope is-global-sidebar v2-studio-mobile-overlay",
        { "is-closing": !props.open },
      ]}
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
        <V2MobileAppMenu onClose={props.onClose} />
      </div>
    </div>
  )
}
