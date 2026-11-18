import { ChevronDown, Ghost, House, MessageCircle, Search } from "lucide-solid"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FLAG_FOLD_THREADS } from "@/api/features"
import { createDeferredOpen } from "@/lib/deferredOpen"
import { useFeature } from "@/hooks/useFeatures"
import { activeBotFor, isBotMainThread } from "./activeBot"
import AgentAvatar from "./AgentAvatar"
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
import ActivityIsland from "@/components/shell/ActivityIsland"
import {
  notificationsPopoverOpen,
  toggleNotificationsPopover,
} from "@/components/notifications/notificationList"
import { AppMark, BrandIcon } from "@/components/shell/Brand"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { GroupMeAvatar } from "./GroupMeAvatar"
import MobileAgentMenu from "@/components/shell/MobileAgentMenu"
import MobileAppMenu from "@/components/shell/MobileAppMenu"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import StudioSidebar from "./StudioSidebar"
import Launcher from "./Launcher"
import StudioHeaderCard from "./StudioHeaderCard"
import SettingsHeaderSwitcher from "./SettingsHeaderSwitcher"
import {
  ShellNavigationContext,
  useShellNavigation,
} from "@/components/shell/ShellNavigationContext"
import FileSuggestionsReviewDialog from "@/components/files/FileSuggestionsReviewDialog"
import WorkspaceStrip from "@/components/shell/WorkspaceStrip"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  agentTasksView,
  filesMemoryView,
  mainSurface,
  settingsReturnSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { settingsReturnLabel } from "@/lib/settingsReturnLabel"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { installDesktopCommandHandler } from "@/lib/desktopCommands"
import { createHotkey } from "@/lib/hotkeys"
import { ModalId, useModal } from "@/hooks/useModal"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { installNativeKeyboardMotion } from "@/lib/nativeKeyboardMotion"
import { track } from "@/lib/analytics"
import { LiveModeHeaderButton } from "@/components/live/LiveModeDock"
import { useThreads } from "@/hooks/useThreads"
import { chatHeaderTitle } from "./chatHeaderTitle"
import { closeContextPane, toggleContextPane } from "./contextPaneNavigation"
import { requestChatSearch } from "./chatSearchRequest"
import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import { useFilesDirectory } from "../files/FilesDirectory"
import {
  rightSidebarOpen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { msg, T, useT } from "@/i18n"
import {
  activateModalFocusTrap,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { DESKTOP_MEDIA_QUERY, panelShowsChats } from "@/lib/shell"
import {
  clampDesktopSidebarWidth,
  DESKTOP_SIDEBAR_KEYBOARD_COARSE_STEP,
  DESKTOP_SIDEBAR_KEYBOARD_STEP,
  DESKTOP_SIDEBAR_MIN_WIDTH,
  desktopSidebarMaxWidth,
  loadDesktopSidebarWidth,
  persistDesktopSidebarWidth,
} from "@/components/shell/desktopSidebarWidth"
import "./app.css"
import "./DesktopWorkspaceEdge.css"
import "./StudioTheme.css"
import "./StudioShell.css"
import type { JSX } from "@solidjs/web"

const MOBILE_SIDEBAR_TRANSITION_MS = 240
const MOBILE_SIDEBAR_EDGE_WIDTH = 24
const MOBILE_SIDEBAR_PWA_EDGE_WIDTH = 56
const MOBILE_SIDEBAR_GESTURE_SLOP = 8
const MOBILE_SIDEBAR_OPEN_THRESHOLD = 48
const DESKTOP_SIDEBAR_STORAGE_KEY = "ditto.v2.desktopSidebarCollapsed"

function loadDesktopSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(DESKTOP_SIDEBAR_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

function persistDesktopSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(DESKTOP_SIDEBAR_STORAGE_KEY, String(collapsed))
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
  if (Math.hypot(deltaX, deltaY) < MOBILE_SIDEBAR_GESTURE_SLOP) {
    return "pending"
  }
  return deltaX > 0 && deltaX > Math.abs(deltaY) * 1.2 ? "horizontal" : "cancel"
}

const ContextRightPane = lazy(
  () => import("@/components/shell/ContextRightPane")
)
// Desktop-only. A static import would let Rollup build a shared chunk with the
// lazy local-chat surface and move ConnectorChat.css out of the app stylesheet,
// reordering the web cascade.
const DesktopChatSync = lazy(() =>
  import("@/desktop/chat-sync").then((module) => ({
    default: module.DesktopChatSync,
  }))
)

interface ShellProps {
  chatFeed: JSX.Element
}

export default function Shell(props: ShellProps) {
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const { isPWA } = getPlatformInfo()
  const t = useT()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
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
  const activeKgID = useActiveGraphKgID()
  createEffect(
    () => [user()?.uid, activeKgID(), isDesktop()] as const,
    () => {
      setContactContext(null)
    }
  )
  const shellSurfaces = useSurfaceCoordinator()
  const shellModal = useModal()
  // Conversational onboarding reveals the chrome as setup progresses
  // (DITTO-2775). Everyone else sees all of it.
  const chrome = useShellChrome()
  // Settings keeps its navigation in the pane, so the pane shows whenever
  // Settings is open, however it was reached.
  const sidebarShown = () =>
    chrome.shows("sidebar") || mainSurface() === "settings"
  // Search shares the persistent header on every viewport.
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchChatsOnly, setQuickSearchChatsOnly] = createSignal(false)
  const openQuickSearch = (
    entry: "keyboard_shortcut" | "sidebar" | "header",
    chatsOnly = false
  ): void => {
    // Search is navigation; it waits with the rest of it during onboarding.
    if (!chrome.shows("navigation")) return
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
      ".quick-search.is-header input"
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
            ? ".studio-panel-search"
            : ".shell-sidebar-toggle"
          : ".studio-header-leading .studio-icon-button"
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
    if (!sidebarShown()) return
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
    }, MOBILE_SIDEBAR_TRANSITION_MS)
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
  // Held back during onboarding, the pane folds away entirely, fold controls
  // and all, and comes back as the person left it.
  const desktopContextPaneVisible = (): boolean =>
    desktopShowsContextPane() && !desktopSidebarCollapsed() && sidebarShown()
  // The folded pane's tools (New chat and the Launcher) read query-backed
  // state as they mount: the feature flags, the agent directory, the unread
  // counts. Mounting them in the fold's own flush entangled the click with
  // any refetch holding that state, so the pane did not fold until it landed
  // (~2 s at 4x CPU after a warm reload or a space switch, DITTO-2802). The
  // fold commits on the click; the tools mount one task later.
  const foldedToolsMounted = createDeferredOpen(desktopSidebarCollapsed)
  const desktopSidebarHasChatHistory = (): boolean =>
    panelShowsChats(mainSurface())
  const desktopSidebarCanResize = (): boolean =>
    desktopContextPaneVisible() && desktopSidebarHasChatHistory()
  const toggleDesktopSidebar = (): void => {
    const collapsed = !desktopSidebarCollapsed()
    // The column-reverse feed keeps its bottom (or the reader's anchor)
    // through the width change by itself.
    setDesktopSidebarCollapsed(collapsed)
    persistDesktopSidebarCollapsed(collapsed)
    queueMicrotask(() => {
      if (collapsed !== desktopSidebarCollapsed()) return
      // The toggle does not move, so focus simply stays on it.
      shellRef
        ?.querySelector<HTMLButtonElement>(".shell-sidebar-toggle")
        ?.focus({ preventScroll: true })
    })
  }

  // Panel resizing. The handle is a `role="separator"` on the panel's trailing
  // edge; dragging it writes `--app-desktop-sidebar-width`, which the desktop
  // grid reads for its first track. Arrow keys move it too, so the split is
  // reachable without a pointer.
  let sidebarResizeStartX = 0
  let sidebarResizeStartWidth = 0
  let desktopSidebarRef: HTMLElement | undefined

  const measuredDesktopSidebarWidth = (): number =>
    desktopSidebarRef?.getBoundingClientRect().width ??
    desktopSidebarWidth() ??
    DESKTOP_SIDEBAR_MIN_WIDTH

  // `role="separator"` with a tabindex is a window splitter, which owes ARIA a
  // real `aria-valuenow` even before the first drag — and the untouched default
  // is a viewport-relative clamp only the layout knows. Observing the panel
  // keeps the reported value and range honest through drags and window resizes.
  const [desktopSidebarBounds, setDesktopSidebarBounds] = createSignal({
    width: desktopSidebarWidth() ?? DESKTOP_SIDEBAR_MIN_WIDTH,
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

  // Each drag step reflows the feed; the column-reverse scroller keeps the
  // bottom pinned (or the reader's anchor, via scroll anchoring) by itself.
  const resizeDesktopSidebar = (width: number | null): void => {
    setDesktopSidebarWidth(width)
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
    if (!desktopSidebarHasChatHistory()) return DESKTOP_SIDEBAR_MIN_WIDTH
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
            ? DESKTOP_SIDEBAR_MIN_WIDTH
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
      ? DESKTOP_SIDEBAR_KEYBOARD_COARSE_STEP
      : DESKTOP_SIDEBAR_KEYBOARD_STEP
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
      document.getElementById("mobile-sidebar")?.getBoundingClientRect()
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
    if (
      isDesktop() ||
      sidebarMounted() ||
      !sidebarShown() ||
      event.touches.length !== 1
    ) {
      sidebarTouchOpenGesture = null
      return
    }

    const touch = event.changedTouches[0]
    const edgeWidth = isPWA
      ? MOBILE_SIDEBAR_PWA_EDGE_WIDTH
      : MOBILE_SIDEBAR_EDGE_WIDTH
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
      deltaX >= MOBILE_SIDEBAR_OPEN_THRESHOLD &&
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
  // Registered here because Shell is what replaced TopBar: it is mounted for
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
      // Held during onboarding (openQuickSearch): no view to record either.
      if (!chrome.shows("navigation")) return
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
  const openNewChat = (entry: "keyboard_shortcut" | "desktop_menu") => {
    // One chat per agent under fold_threads (DITTO-2110).
    if (threadsFolded()) return
    // A new chat leaves Ditto's onboarding chat: navigation, held with it.
    if (!chrome.shows("navigation")) return
    track("threads", { action: "new_chat", entry })
    shellSurfaces.openNewChat()
  }
  createHotkey(
    () => registerableKeyboardShortcut("new-chat"),
    () => openNewChat("keyboard_shortcut"),
    { ignoreInputs: false }
  )
  onSettled(() =>
    installDesktopCommandHandler({
      openNewChat: () => openNewChat("desktop_menu"),
      openSettings: shellSurfaces.openSettings,
    })
  )
  onSettled(() => {
    const disposeKeyboardMotion = isNativePlatform()
      ? installNativeKeyboardMotion()
      : undefined

    const modalRoot = document.getElementById("modal-root")
    const alreadyScoped = modalRoot?.classList.contains("portal-scope")
    modalRoot?.classList.add("portal-scope")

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
      if (!alreadyScoped) modalRoot?.classList.remove("portal-scope")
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
    <ShellNavigationContext
      value={{
        openSidebar,
        sidebarOpen,
        openQuickSearch: () => openQuickSearch("sidebar"),
        contactContext,
        setContactContext,
      }}
    >
      <Show when={window.dittoDesktop?.channels}>
        <Loading fallback={null}>
          <DesktopChatSync user={user} />
        </Loading>
      </Show>
      <div
        ref={(element) => {
          shellRef = element
        }}
        class={[
          "product-shell studio-shell",
          {
            "is-desktop-rail-only": isDesktop() && !desktopContextPaneVisible(),
            "is-desktop-sidebar-resizing": desktopSidebarResizing(),
            "is-mobile-sidebar-dragging": sidebarDragging(),
            "is-mobile-sidebar-open": sidebarOpen(),
            "is-onboarding-no-sidebar": isDesktop() && !sidebarShown(),
            "is-onboarding-revealing-sidebar": chrome.revealing("sidebar"),
          },
        ]}
        style={{
          "--app-mobile-sidebar-drag-offset": `${sidebarDragOffset()}px`,
          ...(desktopSidebarTrackWidth() === null
            ? {}
            : {
                "--app-desktop-sidebar-width": `${desktopSidebarTrackWidth()}px`,
              }),
        }}
        data-app-shell="v2"
      >
        <a
          href="#main-content"
          class="skip-link"
          aria-hidden={sidebarMounted() ? "true" : undefined}
          tabindex={sidebarMounted() ? -1 : undefined}
        >
          Skip to main content
        </a>

        <Show when={isDesktop()}>
          <aside
            ref={observeDesktopSidebarBounds}
            class="desktop-sidebar"
            aria-label="Ditto navigation"
            data-sidebar-state={
              desktopContextPaneVisible() ? "expanded" : "collapsed"
            }
          >
            <DesktopSidebarBoundary
              collapsed={desktopSidebarCollapsed() || !sidebarShown()}
              onToggle={toggleDesktopSidebar}
            />
            <Show when={desktopSidebarCanResize()}>
              <div
                class="desktop-sidebar-resizer"
                data-testid="desktop-sidebar-resizer"
                role="separator"
                aria-orientation="vertical"
                aria-label={t(msg("Resize sidebar"))}
                aria-controls="desktop-context-pane"
                title={t(msg("Drag to resize sidebar. Double-click to reset."))}
                aria-valuemin={DESKTOP_SIDEBAR_MIN_WIDTH}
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

        <Show when={isDesktop() && sidebarShown()}>
          {/* Codex/ChatGPT desktop: the sidebar button lives in the top bar
              and never moves. It folds the whole pane (there is no icon
              rail, DITTO-1753). While folded, New chat and the launcher sit
              beside it, so chatting and every tool stay one click away. */}
          <div class="shell-sidebar-controls">
            <button
              type="button"
              class="studio-icon-button shell-sidebar-toggle"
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
              aria-controls="desktop-context-pane"
              onClick={toggleDesktopSidebar}
            >
              <BrandIcon name="sidebar" />
            </button>
            <Show when={foldedToolsMounted()}>
              {/* One chat per agent under fold_threads (DITTO-2110). */}
              <Show when={!threadsFolded()}>
                <button
                  type="button"
                  class="studio-icon-button"
                  aria-label={t(msg("New chat"))}
                  title={t(msg("New chat"))}
                  onClick={() => shellSurfaces.openNewChat()}
                >
                  <BrandIcon name="chat-plus" />
                </button>
              </Show>
              {/* Library, Code and the other tools stay one click away while the
                  pane is folded: there is no icon rail any more. */}
              <Launcher placement="bottom-start" />
            </Show>
          </div>
        </Show>

        <Show when={sidebarMounted()}>
          <MobileSidebar open={sidebarOpen()} onClose={closeSidebar} />
        </Show>

        <div
          class="shell-stage"
          aria-hidden={sidebarMounted() ? "true" : undefined}
          inert={sidebarMounted() ? true : undefined}
        >
          <ShellHeader
            isDesktop={isDesktop()}
            showSidebarTrigger={!isDesktop() && sidebarShown()}
            onToggleDesktopSidebar={toggleDesktopSidebar}
            quickSearchOpen={quickSearchOpen()}
            quickSearchChatsOnly={quickSearchChatsOnly()}
            onOpenQuickSearch={() => openQuickSearch("header")}
            onOpenChatHistory={() => openQuickSearch("header", true)}
            onCloseQuickSearch={() => setQuickSearchOpen(false)}
            onDismissQuickSearch={dismissQuickSearch}
          />
          <main id="main-content" class="main-content">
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
            <div class="shell-main-layer">
              <Loading fallback={<SurfaceSkeleton />}>{props.chatFeed}</Loading>
            </div>
          </main>
        </div>

        <Show when={sidebarOpen()}>
          <button
            type="button"
            class="sidebar-stage-dismiss"
            data-testid="sidebar-stage-dismiss"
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
      <FileSuggestionsReviewDialog />
    </ShellNavigationContext>
  )
}

function desktopShowsContextPane(): boolean {
  return true
}

function DesktopSidebarBoundary(props: {
  collapsed: boolean
  onToggle: () => void
}) {
  return (
    <Loading fallback={<div class="studio-sidebar" aria-busy="true" />}>
      <StudioSidebar collapsed={props.collapsed} onToggle={props.onToggle} />
    </Loading>
  )
}

function ActivityIslandBoundary() {
  return (
    <Loading
      fallback={
        <div
          class="card-indicator-anchor island-anchor is-resolving"
          data-island-presentation="resolving"
          aria-hidden="true"
        >
          <div class="card-indicator-toggle" />
        </div>
      }
    >
      <ActivityIsland />
    </Loading>
  )
}

function HeaderWorkspaceBoundary(props: {
  returnFocusRef?: () => HTMLButtonElement | undefined
  drawerOpen: boolean
  onDrawerOpenChange: (open: boolean) => void
}) {
  return (
    <Loading
      fallback={<div class="header-workspace-skeleton" aria-hidden="true" />}
    >
      <WorkspaceStrip
        compact
        returnFocusRef={props.returnFocusRef}
        presentation="header-drawer"
        drawerOpen={props.drawerOpen}
        onDrawerOpenChange={props.onDrawerOpenChange}
      />
    </Loading>
  )
}

function ShellHeader(props: {
  isDesktop: boolean
  showSidebarTrigger: boolean
  onToggleDesktopSidebar: () => void
  quickSearchOpen: boolean
  quickSearchChatsOnly: boolean
  onOpenQuickSearch: () => void
  onOpenChatHistory: () => void
  onCloseQuickSearch: () => void
  onDismissQuickSearch: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const chrome = useShellChrome()
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const directory = useFilesDirectory()
  const shellNavigation = useShellNavigation()
  const activeKgID = useActiveGraphKgID()
  const [memoryDrawerOpen, setMemoryDrawerOpen] = createSignal(false)
  let headerRef: HTMLElement | undefined
  const headerSearchOpen = () => props.quickSearchOpen
  const isContinueHome = () =>
    mainSurface() === "new-chat" && !pendingAgentThread()
  let agentMenuTrigger: HTMLButtonElement | undefined
  let homeMenuAction: (() => void) | undefined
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
  const closeContextDrawer = () => closeContextPane(directory.showList)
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
      toggleNotificationsPopover(false)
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
          notificationsPopoverOpen()
        )
          return
        if (
          document.activeElement !== document.body &&
          !contextPanel?.contains(document.activeElement)
        )
          return
        const target =
          compactAgentHeader() && agentMenuTrigger?.isConnected
            ? agentMenuTrigger
            : contextTrigger?.isConnected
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
          ".shell-header, [role='dialog'], [role='alertdialog'], [data-modal-root]"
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
  createEffect(notificationsPopoverOpen, (open) => {
    if (!open || !contextDrawerOpen()) return
    // Keep a dirty file editor mounted until its existing leave guard agrees.
    toggleNotificationsPopover(false)
    switchFromContext(() => toggleNotificationsPopover(true))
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
  const compactAgentHeader = () =>
    !props.isDesktop && isThread() && !connectorSession()
  const openMemoryDrawer = (open: boolean) => {
    if (open && contextDrawerOpen()) {
      switchFromContext(() => {
        toggleNotificationsPopover(false)
        setMemoryDrawerOpen(true)
      })
      return
    }
    if (open) toggleNotificationsPopover(false)
    setMemoryDrawerOpen(open)
  }
  const openChatSearch = () => {
    if (directory.previewTarget()) directory.showList()
    requestChatSearch()
    if (!rightSidebarOpen()) toggleContextPane(directory.showList)
  }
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
    if (isContinueHome()) return t(msg("Home"))
    if (surface === "agent-tasks" && agentTasksView() === "code") return "Code"
    // The memory list and graph live under /files but are what the Launcher
    // calls Memory (DITTO-1789).
    if (surface === "files" && filesMemoryView() !== "closed") return "Memory"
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
        // Desktop renders SettingsHeaderSwitcher instead.
        settings: "Settings",
        archived: "Archive",
      }[surface]
    }

    const threadTitle = chatHeaderTitle(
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

  // Settings names its section in the bar, as its switcher.
  const configurationSpace = () => mainSurface() === "settings"

  const configurationExitLabel = () =>
    t(msg("Back to {{surface}}"), {
      surface: t(settingsReturnLabel(settingsReturnSurface())),
    })

  const showWorkspaceInHeader = () => chrome.shows("workspace")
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
      : notificationsPopoverOpen()
        ? "notifications"
        : memoryDrawerOpen()
          ? "memory"
          : contextDrawerOpen()
            ? "context"
            : "idle"

  createEffect(
    () =>
      [
        showWorkspaceInHeader(),
        headerSearchOpen(),
        notificationsPopoverOpen(),
      ] as const,
    ([showWorkspace, searchOpen, notificationsOpen]) => {
      if (!showWorkspace || searchOpen || notificationsOpen)
        setMemoryDrawerOpen(false)
      if (searchOpen) toggleNotificationsPopover(false)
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
          ".quick-search, .header-context-drawer, [data-header-page-title]"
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
      class={["shell-header", { "is-search-open": headerSearchOpen() }]}
      data-device={props.isDesktop ? "desktop" : "mobile"}
      data-mobile-thread-layout={
        !props.isDesktop && connectorSession() ? "connector" : "standard"
      }
      data-compact-agent-header={compactAgentHeader() ? "true" : undefined}
      data-header-drawer-layout={headerDrawerLayout()}
      data-onboarding-revealing={chrome.revealingList() || undefined}
    >
      <StudioHeaderCard />
      <div class="studio-header-leading">
        <Show
          when={
            !isContinueHome() &&
            !compactAgentHeader() &&
            chrome.shows("navigation")
          }
        >
          <button
            type="button"
            class="studio-icon-button header-home-button"
            aria-label={t(msg("Open your home"))}
            title={t(msg("Your home"))}
            onClick={() =>
              switchFromContext(() => surfaces.openChatDirectory())
            }
          >
            <House size={17} aria-hidden="true" />
          </button>
        </Show>
        {/* The one exit from Settings, at every width: back to the chat (or
          page) it was opened from. Escape does the same on
          desktop (ditto-app#2962). */}
        <Show when={configurationSpace()}>
          <button
            type="button"
            class="studio-icon-button studio-back"
            data-testid="configuration-exit"
            aria-label={configurationExitLabel()}
            title={configurationExitLabel()}
            onClick={() => surfaces.returnFromSettings()}
          >
            <BrandIcon name="back" />
          </button>
        </Show>
        {/* Home keeps the same pane control as every other narrow surface,
          so the Ditto pane is one tap away there too (DITTO-2612). */}
        <Show when={props.showSidebarTrigger}>
          <button
            type="button"
            class="studio-icon-button"
            aria-label={props.isDesktop ? "Expand sidebar" : "Open app menu"}
            aria-haspopup={props.isDesktop ? undefined : "dialog"}
            aria-expanded={
              (props.isDesktop ? false : shellNavigation.sidebarOpen())
                ? "true"
                : "false"
            }
            aria-controls={
              props.isDesktop ? "desktop-context-pane" : "mobile-sidebar"
            }
            onClick={(event) =>
              props.isDesktop
                ? props.onToggleDesktopSidebar()
                : shellNavigation.openSidebar(event.currentTarget)
            }
          >
            <BrandIcon name="sidebar" />
          </button>
        </Show>
        <div class="studio-breadcrumbs">
          <h1 data-header-page-title>
            <Show when={isThread() || localHeaderSession()}>
              <span class="studio-chat-logo" aria-hidden="true">
                <Show
                  when={connectorSession()}
                  fallback={
                    <Show when={activeBot()} fallback={<AppMark size={24} />}>
                      {(bot) => <AgentAvatar agent={bot()} size={24} />}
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
                      <GroupMeAvatar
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
                  <Show
                    when={isContinueHome()}
                    fallback={
                      <span class="studio-header-title">{headerTitle()}</span>
                    }
                  >
                    <DropdownMenu placement="bottom-start">
                      <DropdownMenuTrigger
                        class="inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-base font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                        aria-label={t(msg("Home menu"))}
                      >
                        {t(msg("Home"))}{" "}
                        <ChevronDown
                          size={16}
                          class="text-muted-foreground"
                          aria-hidden="true"
                        />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        class="w-56"
                        onCloseAutoFocus={(event) => {
                          const action = homeMenuAction
                          homeMenuAction = undefined
                          if (!action) return
                          event.preventDefault()
                          action()
                        }}
                      >
                        <DropdownMenuItem
                          class="min-h-11"
                          onSelect={() => {
                            homeMenuAction = () => surfaces.openNewChat()
                          }}
                        >
                          <MessageCircle /> {t(msg("Chat with Ditto"))}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          class="min-h-11"
                          onSelect={() => {
                            homeMenuAction = props.onOpenQuickSearch
                          }}
                        >
                          <Search /> {t(msg("Search Ditto"))}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          class="min-h-11"
                          onSelect={() => {
                            homeMenuAction = () => {
                              track("temporary_chat", {
                                action: "view",
                                entry: "header",
                              })
                              surfaces.openTemporaryChats({ focus: true })
                            }
                          }}
                        >
                          <Ghost /> {t(msg("Temporary chat"))}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </Show>
                  <Show when={localHeaderSession()}>
                    <span class="ditto-local-badge">Local</span>
                  </Show>
                </>
              }
            >
              <SettingsHeaderSwitcher activeTab={settingsSurfaceTab()} />
            </Show>
          </h1>
        </div>
      </div>
      <Show when={!isContinueHome() && chrome.shows("navigation")}>
        <button
          type="button"
          class="studio-icon-button header-search-trigger"
          aria-label="Search Ditto"
          title="Search Ditto"
          aria-expanded={headerSearchOpen() ? "true" : "false"}
          onClick={props.onOpenQuickSearch}
        >
          <BrandIcon name="search" />
        </button>
      </Show>
      {/* Temporary chat is a header toggle (ChatGPT convention), so the
        composer's slot beside Send can hold Live mode. Pressed while the
        Temporary Chats surface is open; pressing it again returns to Chats. */}
      <Show
        when={
          chatComposerSurface() && !isContinueHome() && chrome.shows("tools")
        }
      >
        <button
          type="button"
          class="studio-icon-button header-temporary-toggle"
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
          <BrandIcon name="temporary-chat" />
        </button>
      </Show>
      {/* Surfaces without a composer start live mode from here. */}
      <Show when={chrome.shows("tools")}>
        <LiveModeHeaderButton class="studio-icon-button header-live-mode" />
      </Show>
      <Show when={showWorkspaceInHeader()}>
        <HeaderWorkspaceBoundary
          drawerOpen={memoryDrawerOpen()}
          returnFocusRef={() =>
            compactAgentHeader() ? agentMenuTrigger : undefined
          }
          onDrawerOpenChange={openMemoryDrawer}
        />
      </Show>
      <Show when={chrome.shows("notifications")}>
        <ActivityIslandBoundary />
      </Show>
      <Show
        when={
          compactAgentHeader() &&
          (chrome.shows("chat-tools") || chrome.shows("notifications"))
        }
      >
        <MobileAgentMenu
          triggerRef={(element) => {
            agentMenuTrigger = element
          }}
          onOpen={() => {
            setMemoryDrawerOpen(false)
            toggleNotificationsPopover(false)
          }}
          onHistory={
            chrome.shows("navigation") ? props.onOpenChatHistory : undefined
          }
          onSearch={chrome.shows("chat-tools") ? openChatSearch : undefined}
          onMemory={
            chrome.shows("workspace") ? () => openMemoryDrawer(true) : undefined
          }
          onNotifications={
            chrome.shows("notifications")
              ? () => toggleNotificationsPopover(true)
              : undefined
          }
          onDetails={
            chrome.shows("chat-tools")
              ? () => toggleContextPane(directory.showList)
              : undefined
          }
          onHome={
            chrome.shows("navigation")
              ? () => switchFromContext(() => surfaces.openChatDirectory())
              : undefined
          }
          onTemporaryChat={
            chrome.shows("tools")
              ? () => {
                  track("temporary_chat", {
                    action: "view",
                    entry: "header_menu",
                  })
                  surfaces.openTemporaryChats({ focus: true })
                }
              : undefined
          }
        />
      </Show>
      <Show when={isThread() && chrome.shows("chat-tools")}>
        <button
          type="button"
          class="studio-icon-button studio-chat-search-toggle"
          aria-label={t(msg("Search this chat"))}
          title={t(msg("Search this chat"))}
          aria-controls="v2-context-right-pane"
          aria-expanded={rightSidebarOpen() ? "true" : "false"}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            openChatSearch()
          }}
        >
          <BrandIcon name="search" />
        </button>
        <button
          type="button"
          ref={(element) => {
            contextTrigger = element
          }}
          class="studio-icon-button studio-context-toggle"
          aria-label={
            rightSidebarOpen() ? "Hide chat details" : "Show chat details"
          }
          title="Chat details"
          aria-expanded={rightSidebarOpen() ? "true" : "false"}
          aria-controls="v2-context-right-pane"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            toggleContextPane(directory.showList)
          }}
        >
          <BrandIcon name="info" />
        </button>
      </Show>
      <Show when={contextMounted()}>
        <section
          ref={(element) => {
            contextPanel = element
          }}
          id="v2-context-right-pane"
          class="header-context-drawer"
          role="region"
          aria-label="Chat details"
          tabindex="-1"
          data-active={contextDrawerOpen() ? "true" : "false"}
          inert={!contextDrawerOpen()}
          aria-hidden={contextDrawerOpen() ? undefined : "true"}
        >
          <Loading
            fallback={
              <div class="header-context-loading" role="status">
                <T>Loading chat details…</T>
              </div>
            }
          >
            <ContextRightPane headerDrawer />
          </Loading>
        </section>
      </Show>
      <Loading
        fallback={
          <Show when={headerSearchOpen()}>
            <div class="quick-search is-header" aria-busy="true">
              <div class="quick-search-panel">
                <div class="quick-search-header">
                  <label class="search-field quick-search-field">
                    <BrandIcon name="search" />
                    <input
                      disabled
                      aria-label="Loading search"
                      placeholder="Search Ditto…"
                    />
                  </label>
                  <button
                    type="button"
                    class="icon-action quick-search-close"
                    aria-label="Close search"
                    onClick={props.onDismissQuickSearch}
                  >
                    <BrandIcon name="close" />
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
function MobileSidebar(props: { onClose: () => void; open: boolean }) {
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
        "sidebar-overlay portal-scope is-global-sidebar studio-mobile-overlay",
        { "is-closing": !props.open },
      ]}
    >
      <div
        ref={(element) => {
          panelRef = element
        }}
        id="mobile-sidebar"
        class="mobile-sidebar is-app-menu"
        role="dialog"
        aria-modal="true"
        data-modal-root="true"
        data-modal-z-index="120"
        data-sidebar-state="app-menu"
        aria-label={t(msg("App menu"))}
        tabindex="-1"
      >
        <MobileAppMenu onClose={props.onClose} />
      </div>
    </div>
  )
}
