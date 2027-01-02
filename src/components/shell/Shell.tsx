import { activePersonalPRThreadId } from "@/lib/codeThreads"
import { ChevronLeft, Info, MessageCircle, Minus } from "lucide-solid"
import { PanelDivider } from "@/components/shell/PanelDivider"
import { setNotificationsDock } from "@/lib/notificationsDock"
import {
  FLAG_ANDROID_RENDERING_STABILITY,
  FLAG_FOLD_THREADS,
  FLAG_LOCAL_COMPUTERS,
} from "@/api/features"
import { detachBrowserChat } from "@/components/desktop/browserChat"
import { useFloatingChatDrag } from "./useFloatingChatDrag"
import { computerDock } from "@/lib/computerDock"
import { dockedBrowserOpen, dockedBrowserWidth } from "@/lib/dockedBrowserState"
import { afterNextPaint, createDeferredOpen } from "@/lib/deferredOpen"
import { useFeature } from "@/hooks/useFeatures"
import { setAndroidRenderingStabilityEnabled } from "@/lib/androidRenderingStability"
import { activeBotFor, distinctBotLabel, isBotMainThread } from "./activeBot"
import AgentAvatar from "./AgentAvatar"
import { storedPixelLook } from "./PixelAvatar"
import { CustomizeAgentModal } from "@/components/agents/CustomizeAgentModal"
import { customizeAgentTarget } from "@/components/agents/customizeAgentModalState"
import { agentActionTarget } from "@/components/agents/agentActionModalState"
import { MoveAgentModalHost } from "@/components/agents/MoveAgentDialog"
import { moveAgentTarget } from "@/components/agents/moveAgentModalState"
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
  untrack,
} from "solid-js"
import { markStudioShell } from "@/lib/studioShellMark"
import { setTopDrawerHeaderBusy } from "@/lib/topDrawer"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import ActivityIsland from "@/components/shell/ActivityIsland"
import { showCardsRequests } from "@/components/files/cardSurfaceState"
import {
  notificationsPopoverOpen,
  toggleNotificationsPopover,
} from "@/components/notifications/notificationList"
import { AppMark, BrandIcon } from "@/components/shell/Brand"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  ExternalChatAvatar,
  externalChatAvatarSource,
} from "./ExternalChatAvatar"
import { GroupMeAvatar } from "./GroupMeAvatar"
import MobileAgentMenu from "@/components/shell/MobileAgentMenu"
import MobileAppMenu from "@/components/shell/MobileAppMenu"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import StudioSidebar from "./StudioSidebar"
import StudioHeaderCard from "./StudioHeaderCard"
import { pageHasHeading } from "./PageHeading"
import SettingsHeaderSwitcher from "./SettingsHeaderSwitcher"
import {
  ShellNavigationContext,
  useShellNavigation,
} from "@/components/shell/ShellNavigationContext"
import FileSuggestionsReviewDialog from "@/components/files/FileSuggestionsReviewDialog"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { SetupEscapeButton } from "@/components/onboarding/SetupEscapeButton"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useAuth } from "@/hooks/useAuth"
import { useChatAppsPrefsSync } from "@/hooks/useChatAppsPrefsSync"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useCourseHomeLanding } from "@/hooks/useCourseHomeLanding"
import { useStudentSpaceThreadRedirect } from "@/hooks/useStudentSpaceThreadRedirect"
import {
  activeSubjectData,
  agentTasksView,
  filesMemoryView,
  filesRouteState,
  mainSurface,
  memoriesTab,
  settingsReturnSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { FILE_CATEGORIES } from "@/components/files/filesState"
import { settingsHeadingForTab } from "@/components/modals/Settings/settingsNav"
import { DEFAULT_DOCUMENT_TITLE, shellDocumentTitle } from "@/lib/documentTitle"
import { settingsReturnLabel } from "@/lib/settingsReturnLabel"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { installDesktopCommandHandler } from "@/lib/desktopCommands"
import { isComposingKey } from "@/lib/isComposingKey"
import { createHotkey } from "@/lib/hotkeys"
import { ModalId, useModal } from "@/hooks/useModal"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { installNativeKeyboardMotion } from "@/lib/nativeKeyboardMotion"
import { track } from "@/lib/analytics"
import { LiveModeHeaderButton } from "@/components/live/LiveModeDock"
import { useThreads } from "@/hooks/useThreads"
import { surfaceNavigationRequests } from "@/lib/surfaceNavigation"
import { chatHeaderTitle } from "./chatHeaderTitle"
import { closeContextPane, toggleContextPane } from "./contextPaneNavigation"
import { requestChatSearch } from "./chatSearchRequest"
import {
  afterPendingSurfaceLeave,
  deferSurfaceLeave,
  hasBlockingSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  clearMobileNavHistoryEntry,
  isMobileDrillHistoryState,
  isMobileHomeHistoryState,
  isMobileSidebarHistoryState,
  isMobileStageHistoryState,
  markMobileHomeHistoryEntry,
  mobileHomeListed,
  pushMobileDrillHistoryEntry,
  pushMobileStageHistoryEntry,
  setMobileHomeOpen,
  setMobileNavDisabledForDesktop,
} from "@/lib/mobileHomeHistory"
import { setSidebarDrill, sidebarDrill, type SidebarDrill } from "./agentPane"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { useMessageBack } from "@/components/chat-message/useMessageBack"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import { isFilePreviewReturnFocusAvailable } from "@/components/files/filePreviewFocusReturn"
import { useFilesDirectory } from "../files/FilesDirectory"
import {
  rightSidebarDirectPreview,
  rightSidebarFullscreen,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarDirectPreview,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
  takeDirectPreviewOpener,
} from "@/hooks/useArtifactViewer"
import { floatingChatYielded } from "./floatingChatYield"
import { msg, T, useT } from "@/i18n"
import {
  activateModalFocusTrap,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import {
  DESKTOP_MEDIA_QUERY,
  destinationForSurface,
  panelShowsChats,
} from "@/lib/shell"
import { isMobileHomePath } from "@/lib/viewRoutes"
import SidebarPrototype, {
  followSidebarDrag,
  PROTOTYPE_MOTION_MS,
  sidebarVariant,
} from "./SidebarPrototype"
export { isMobileHomePath }
import {
  loadDesktopSidebarCollapsed,
  setDesktopSidebarCollapsedState,
  sidebarUrlOverride,
} from "@/lib/appPageRoutes"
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
/** Longest a cold launch keeps the chat unbuilt behind the phone home. */
const HIDDEN_CHAT_MOUNT_MS = 1500
const MOBILE_SIDEBAR_EDGE_WIDTH = 24
const MOBILE_SIDEBAR_PWA_EDGE_WIDTH = 56
const MOBILE_SIDEBAR_GESTURE_SLOP = 8
const MOBILE_SIDEBAR_OPEN_THRESHOLD = 48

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

// Always mounted below, so this loads as soon as the shell has rendered. Its
// field is then there to take focus inside the tap that opens search.
const QuickSearch = lazy(() => import("@/components/QuickSearch"))
const SpaceSwitcherDialog = lazy(
  () => import("@/components/spaces/SpaceSwitcherDialog")
)
const AgentActionModalHost = lazy(
  () => import("@/components/agents/AgentActionModalHost")
)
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
const DockedLocalBrowser = lazy(
  () => import("@/components/desktop/DockedLocalBrowser")
)

interface ShellProps {
  /**
   * Phones open on the agents list when launched at the app root. The app
   * screen opts in; embedded/test shells keep showing their chat.
   */
  landOnMobileHome?: boolean
  readerKey?: string | null
  chatFeed: JSX.Element
}

export default function Shell(props: ShellProps) {
  onCleanup(markStudioShell())
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const { isPWA } = getPlatformInfo()
  const t = useT()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const showDockedLocalBrowser = () =>
    localComputersEnabled() &&
    isDesktop() &&
    Boolean(window.dittoDesktop?.localBrowser?.dockOpen) &&
    dockedBrowserOpen()
  const initialDesktopSidebarCollapsed = (() => {
    const urlState = untrack(sidebarUrlOverride)
    if (urlState === "open") return false
    if (urlState === "closed") return true
    return loadDesktopSidebarCollapsed()
  })()
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = createSignal(
    initialDesktopSidebarCollapsed
  )
  createEffect(desktopSidebarCollapsed, (collapsed) => {
    setDesktopSidebarCollapsedState(collapsed, {
      persist: false,
      fromUrl: true,
    })
  })
  createEffect(sidebarUrlOverride, (urlState) => {
    if (urlState === "open") setDesktopSidebarCollapsed(false)
    else if (urlState === "closed") setDesktopSidebarCollapsed(true)
  })
  // `null` keeps the approved 248px sidebar default; a
  // number pins the grid track to the width the user dragged to.
  const [desktopSidebarWidth, setDesktopSidebarWidth] = createSignal<
    number | null
  >(loadDesktopSidebarWidth())
  const [desktopSidebarResizing, setDesktopSidebarResizing] =
    createSignal(false)
  // Conversational onboarding reveals the chrome as setup progresses
  // (DITTO-2775). Everyone else sees all of it.
  const chrome = useShellChrome()
  // Settings keeps its navigation in the pane, so the pane shows whenever
  // Settings is open, however it was reached.
  const sidebarShown = () =>
    chrome.shows("sidebar") || mainSurface() === "settings"
  // Cold launch on mobile starts already on the Agents home screen with no
  // initial slide-in animation or 1-frame flash of Main Ditto underneath.
  const mountNavigationRequests = untrack(surfaceNavigationRequests)
  const proto = sidebarVariant()
  const [protoOpen, setProtoOpen] = createSignal(false)
  const [protoSettled, setProtoSettled] = createSignal(false)
  let protoTimer: ReturnType<typeof setTimeout> | undefined
  // The attribute moves the panel in the tap's own frame; the signals, which
  // can wait on other work, only carry accessibility state.
  const showProto = (open: boolean): void => {
    if (!shellRef) return
    const nav = shellRef.querySelector<HTMLElement>("#proto-nav")
    if (!nav) return
    // Off screen, the panel must not take focus. Lifting that restyles it, so
    // the press does it and the release only has to move the panel.
    prepareProto()
    shellRef.toggleAttribute("data-proto-open", open)
    setProtoOpen(open)
    clearTimeout(protoTimer)
    protoTimer = setTimeout(() => {
      setProtoSettled(open)
      nav.inert = !open
    }, PROTOTYPE_MOTION_MS + 40)
  }
  const prepareProto = (): void => {
    const nav = shellRef?.querySelector<HTMLElement>("#proto-nav")
    if (!nav) return
    if (nav.inert) {
      nav.inert = false
      // The agents scroll themselves to the open one; a menu starts at its top.
      const places = nav.querySelector(".proto-cover .studio-sidebar-scroll")
      if (places) places.scrollTop = 0
    }
    const corner = shellRef
      ?.querySelector(".studio-header-leading .studio-icon-button")
      ?.getBoundingClientRect()
    // Match the corner button once; it does not move afterwards.
    if (!corner?.width || nav.style.getPropertyValue("--proto-toggle-x")) return
    nav.style.setProperty("--proto-toggle-x", `${corner.left}px`)
    nav.style.setProperty("--proto-toggle-y", `${corner.top}px`)
  }
  const initialMobileHomeOpen =
    !proto &&
    Boolean(props.landOnMobileHome) &&
    !untrack(isDesktop) &&
    untrack(sidebarShown) &&
    typeof window !== "undefined" &&
    isMobileHomePath(window.location.pathname)
  const [sidebarOpen, setSidebarOpen] = createSignal(initialMobileHomeOpen)
  const [sidebarDragging, setSidebarDragging] = createSignal(false)
  const [returningToAgents, setReturningToAgents] = createSignal(false)
  const [sidebarInstantOpen, setSidebarInstantOpen] = createSignal(
    initialMobileHomeOpen
  )
  if (initialMobileHomeOpen) {
    markMobileHomeHistoryEntry()
  }
  // The phone home covers the whole stage, so building the chat under it only
  // delays the first screen. Mount the chat once home has painted its agents,
  // or at once if anything uncovers the stage sooner. It then stays mounted.
  const [chatMounted, setChatMounted] = createSignal(!initialMobileHomeOpen)
  const chatShown = () => chatMounted() || !sidebarOpen() || sidebarDragging()
  const mountChat = () => void setChatMounted(true)
  createEffect(chatShown, (shown) => {
    if (shown) {
      mountChat()
      return
    }
    // Home may be waiting on the network, or be showing something else.
    const timer = setTimeout(mountChat, HIDDEN_CHAT_MOUNT_MS)
    return () => clearTimeout(timer)
  })
  createEffect(
    () => !chatShown() && mobileHomeListed(),
    (listed) => (listed ? afterNextPaint(mountChat) : undefined)
  )
  createEffect(
    () => !isDesktop() && sidebarOpen(),
    (open) => {
      setMobileHomeOpen(open)
    }
  )
  let pendingProgrammaticStagePop = false
  let pendingProgrammaticDrillPop = false
  let reopenStageAfterPop = false
  let reopenDrillAfterPop = false
  let lastMobileDrill: SidebarDrill | null = null
  const commitMobileStageFromSidebar = (): void => {
    if (isDesktop() || typeof window === "undefined") return
    if (pendingProgrammaticStagePop || pendingProgrammaticDrillPop) {
      reopenStageAfterPop = mainSurface() !== "settings"
      reopenDrillAfterPop = false
    } else if (mainSurface() !== "settings") {
      pushMobileStageHistoryEntry()
    }
  }
  const [contactContext, setContactContext] = createSignal<{
    contactId: string
    threadId: string
  } | null>(null)
  const [sidebarClosing, setSidebarClosing] = createSignal(false)
  const [sidebarDragOffset, setSidebarDragOffset] = createSignal(0)
  const { user } = useAuth()
  useChatAppsPrefsSync()
  useStudentSpaceThreadRedirect()
  useCourseHomeLanding()
  const { sidebarCounts } = useThreads()
  const activeKgID = useActiveGraphKgID()
  createEffect(
    () => [user()?.uid, activeKgID(), isDesktop()] as const,
    ([uid, _kg, desktop], prev) => {
      setContactContext(null)
      if (desktop || (prev && prev[0] !== uid)) {
        lastMobileDrill = null
      } else if (lastMobileDrill?.kind === "agent") {
        lastMobileDrill = null
      }
    }
  )
  const shellSurfaces = useSurfaceCoordinator()
  const shellModal = useModal()
  // Search shares the persistent header on every viewport.
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchChatsOnly, setQuickSearchChatsOnly] = createSignal(false)
  const [spacePaletteOpen, setSpacePaletteOpen] = createSignal(false)
  const openQuickSearch = (
    entry: "keyboard_shortcut" | "sidebar" | "header",
    chatsOnly = false,
    query?: string
  ): void => {
    // Search is navigation; it waits with the rest of it during onboarding.
    if (!chrome.shows("navigation")) return
    if (
      rightSidebarOpen() &&
      deferSurfaceLeave(() => openQuickSearch(entry, chatsOnly, query))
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
      setSidebarInstantOpen(false)
      setSidebarDragging(false)
      setSidebarDragOffset(0)
      setSidebarClosing(false)
      setSidebarOpen(false)
      setMobileHomeOpen(false)
      commitMobileStageFromSidebar()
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
    if (input && query?.trim()) {
      // Carry the term over through the field's own input handler, so the
      // palette searches exactly as if it had been typed there.
      input.value = query
      input.dispatchEvent(new Event("input", { bubbles: true }))
    }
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
            : ".studio-rail__search, .shell-sidebar-toggle"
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
  onSettled(() => {
    if (!proto || !shellRef) return
    const shell = shellRef
    const press = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".studio-header-leading")
      )
        prepareProto()
    }
    shell.addEventListener("pointerdown", press, { passive: true })
    const release =
      proto === "push"
        ? followSidebarDrag(shell, () => protoOpen(), showProto)
        : undefined
    return () => {
      shell.removeEventListener("pointerdown", press)
      release?.()
    }
  })

  const clearSidebarCloseTimer = (): void => {
    if (sidebarCloseTimer === undefined) return
    clearTimeout(sidebarCloseTimer)
    sidebarCloseTimer = undefined
  }
  const openSidebar = (
    returnFocusTo?: HTMLElement,
    options?: { fromHistory?: boolean }
  ): void => {
    if (!sidebarShown()) return
    if (proto && !isDesktop()) {
      showProto(true)
      return
    }
    if (isDesktop()) {
      if (desktopSidebarCollapsed()) {
        setDesktopSidebarCollapsed(false)
        setDesktopSidebarCollapsedState(false)
      }
      queueMicrotask(() => {
        const target = shellRef?.querySelector<HTMLElement>(
          `#studio-settings-tab-${settingsSurfaceTab()}`
        )
        target?.focus({ preventScroll: true })
      })
      return
    }
    const wasOpen = sidebarOpen()
    if (!wasOpen) setReturningToAgents(!!options?.fromHistory)
    clearSidebarCloseTimer()
    sidebarTouchOpenGesture = null
    sidebarReturnFocus =
      returnFocusTo ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null)
    setSidebarInstantOpen(false)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    setSidebarClosing(false)
    setSidebarOpen(true)
    setMobileHomeOpen(true)
    if (!options?.fromHistory && !wasOpen && typeof window !== "undefined") {
      if (isMobileStageHistoryState(window.history.state)) {
        pendingProgrammaticStagePop = true
        reopenStageAfterPop = false
        window.history.back()
      } else if (!isMobileSidebarHistoryState(window.history.state)) {
        markMobileHomeHistoryEntry()
      }
    }
  }
  const closeSidebar = (options?: { fromHistory?: boolean }): void => {
    if (!sidebarOpen()) return
    clearSidebarCloseTimer()
    setSidebarInstantOpen(false)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    // Keep the underlying menu mounted before the foreground sheet starts its
    // return transition. Reversing these two writes briefly unmounted the menu
    // and made the close animation reveal an empty canvas.
    setSidebarClosing(true)
    setSidebarOpen(false)
    setMobileHomeOpen(false)
    if (!options?.fromHistory) {
      commitMobileStageFromSidebar()
    }
    sidebarCloseTimer = setTimeout(() => {
      sidebarCloseTimer = undefined
      setSidebarClosing(false)
      restoreFocusAfterModalClose(sidebarReturnFocus)
      sidebarReturnFocus = null
    }, MOBILE_SIDEBAR_TRANSITION_MS)
  }
  const sidebarMounted = (): boolean =>
    !isDesktop() && (sidebarOpen() || sidebarClosing())
  // Home covers the stage on phones: any explicit navigation (a
  // notification, live action, quick search, or home's own taps) brings its
  // destination forward. See surfaceNavigation for why this is not inferred
  // from the active thread.
  createEffect(surfaceNavigationRequests, (count, previous) => {
    if (previous === undefined || count === previous) return
    if (!isDesktop() && sidebarOpen()) closeSidebar()
  })
  // "View all" opens the inbox in the stage without navigating anywhere. Home
  // steps aside for it too.
  createEffect(showCardsRequests, (count, previous) => {
    if (previous === undefined || count === previous) return
    if (!isDesktop() && sidebarOpen()) closeSidebar()
  })
  createEffect(
    () => props.readerKey,
    (key) => {
      if (key && !isDesktop() && sidebarOpen()) closeSidebar()
    }
  )
  // Phones land on the agents list, not on a chat: a cold launch at the app
  // root (no thread in the URL) opens home. Deep links keep their chat.
  let mobileHomeLanded = initialMobileHomeOpen
  createEffect(
    () => [isDesktop(), sidebarShown()] as const,
    ([desktop, shown]) => {
      if (
        proto ||
        !props.landOnMobileHome ||
        mobileHomeLanded ||
        desktop ||
        !shown
      )
        return
      mobileHomeLanded = true
      // Someone who already opened something while the app loaded stays
      // there; home must not pop over it.
      if (untrack(surfaceNavigationRequests) > mountNavigationRequests) return
      if (isMobileHomePath(window.location.pathname)) openSidebar()
    }
  )
  // Context belongs to the conversation, including an editor opened from it.
  // Surface coordinator leave guards run before any destination change.
  const conversationSurface = (): boolean =>
    ["chat", "new-chat", "temporary"].includes(mainSurface())
  const chatFiles = useFilesDirectory()
  const [stageWidth, setStageWidth] = createSignal(0)
  const [panelWidth, setPanelWidth] = createSignal<number>()
  const [browserFull, setBrowserFull] = createSignal(false)
  const [minimized, setMinimized] = createSignal(false)
  const fullBrowser = () =>
    conversationSurface() && showDockedLocalBrowser() && browserFull()
  const floating = () =>
    conversationSurface() &&
    (fullBrowser() || (rightSidebarOpen() && rightSidebarFullscreen()))
  let chatMain: HTMLElement | undefined
  const [nativeChat, setNativeChat] =
    createSignal<ReturnType<typeof detachBrowserChat>>()
  createEffect(fullBrowser, (expanded) => {
    if (!expanded || !chatMain) return
    const overlay = detachBrowserChat(chatMain, () => setNativeChat(undefined))
    if (!overlay) return
    setNativeChat(overlay)
    return overlay.close
  })
  createEffect(
    () => [nativeChat(), minimized()] as const,
    ([overlay, mini]) => overlay?.update(mini)
  )
  // An artifact chat open over the full view stands in for the mini chat.
  const chatYielded = () => floating() && floatingChatYielded()
  // The floating window can be dragged by its header (FB-151). In the native
  // browser-chat window the OS window owns the position instead.
  const floatingDrag = useFloatingChatDrag({
    element: () => chatMain,
    enabled: () => floating() && !nativeChat() && !chatYielded(),
  })
  const docked = () => stageWidth() >= 720 && !floating()
  // Too narrow for a pane beside the chat, so Chat details takes the screen.
  const fullScreenDetails = () => !isDesktop() && stageWidth() < 720
  // Room given up on the right: the local browser, then the live computer.
  const stageRightInset = () => {
    const dock = computerDock()
    return (
      (showDockedLocalBrowser() && !fullBrowser() ? dockedBrowserWidth() : 0) +
      (dock?.side === "right" ? dock.size : 0)
    )
  }
  // Notifications share the docked column on desktop, at the same width.
  createEffect(
    () =>
      isDesktop() && docked()
        ? {
            available: stageWidth(),
            width: panelWidth(),
            resize: (width: number | undefined) => {
              setPanelWidth(width)
            },
            besidePage: conversationSurface(),
          }
        : undefined,
    (dock) => {
      setNotificationsDock(dock)
    }
  )
  onCleanup(() => setNotificationsDock(undefined))
  const panelBesidePage = () =>
    docked() &&
    (rightSidebarOpen() ||
      (isDesktop() && conversationSurface() && notificationsPopoverOpen()))
  createEffect(showDockedLocalBrowser, (open) => {
    if (!open) setBrowserFull(false)
  })
  // Leave the library unobstructed. Open chat immediately over artifacts
  // and native browser content, preserving a manual minimize until exit.
  createEffect(floating, (active) => {
    setMinimized(
      active && !untrack(fullBrowser) && !untrack(chatFiles.previewTarget)
    )
  })
  let stage: HTMLDivElement | undefined
  onSettled(() => {
    if (!stage || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]
      if (box) setStageWidth(Math.floor(box.contentRect.width))
    })
    observer.observe(stage)
    return () => observer.disconnect()
  })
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
  // The folded rail (New chat, the Launcher, the agents) reads query-backed
  // state as it mounts: the feature flags, the agent directory, the unread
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
    setDesktopSidebarCollapsedState(collapsed)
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
    if (
      isComposingKey(event) ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      (event.shiftKey &&
        event.key !== "ArrowLeft" &&
        event.key !== "ArrowRight")
    )
      return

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
    // The push option tracks the finger itself.
    if (proto === "push") return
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
    setMobileNavDisabledForDesktop(desktop)
    if (!desktop) return
    clearSidebarCloseTimer()
    clearMobileNavHistoryEntry()
    setSidebarInstantOpen(false)
    setSidebarOpen(false)
    setMobileHomeOpen(false)
    setSidebarClosing(false)
    setSidebarDragging(false)
    setSidebarDragOffset(0)
    pendingProgrammaticStagePop = false
    pendingProgrammaticDrillPop = false
    reopenStageAfterPop = false
    reopenDrillAfterPop = false
    lastMobileDrill = null
    sidebarTouchOpenGesture = null
    sidebarReturnFocus = null
  })

  // The explicitly opened Code list is a drill, even though it has no
  // chat provider. Popping it must leave the underlying Code task intact.
  const codeListOpen = () =>
    sidebarOpen() &&
    !returningToAgents() &&
    destinationForSurface(mainSurface()) === "code"
  // Keep mobile sidebar drill views (Chat Apps, agent history) in browser
  // history as a single `drill` entry above `home` so Android/browser Back
  // returns to the mobile Agents home screen instead of exiting the app.
  createEffect(
    () =>
      [!isDesktop(), sidebarOpen(), sidebarDrill(), codeListOpen()] as const,
    ([mobile, open, drill, codeList]) => {
      if (!mobile || !open || typeof window === "undefined") return
      if (drill || codeList) {
        lastMobileDrill = drill
        if (pendingProgrammaticDrillPop || pendingProgrammaticStagePop) {
          reopenDrillAfterPop = true
          return
        }
        if (isMobileHomeHistoryState(window.history.state)) {
          pushMobileDrillHistoryEntry()
        } else if (!isMobileDrillHistoryState(window.history.state)) {
          markMobileHomeHistoryEntry()
          pushMobileDrillHistoryEntry()
        }
        return
      }
      if (isMobileDrillHistoryState(window.history.state)) {
        pendingProgrammaticDrillPop = true
        reopenDrillAfterPop = false
        reopenStageAfterPop = false
        window.history.back()
      }
    }
  )

  // Hardware/browser Back on phones pops the single stage entry back to the
  // mobile Agents home or drilled Chat App list instead of cycling through
  // previous chats, and pops a drilled list back to the mobile Agents home.
  if (typeof window !== "undefined") {
    const isAppDrillProviderAvailable = (provider: string): boolean => {
      const target = normalizeChatSidebarProvider(provider)
      if (
        (target === "discord" || target === "googlemessages") &&
        window.dittoDesktop?.channels
      )
        return true
      const providers = sidebarCounts?.()?.providers
      if (!providers) return true
      return providers.some(
        (row) =>
          normalizeChatSidebarProvider(row.provider) === target && row.total > 0
      )
    }

    const restoreLastMobileDrillIfAvailable = (): void => {
      const current = sidebarDrill()
      if (current) {
        if (
          current.kind === "app" &&
          !isAppDrillProviderAvailable(current.provider)
        ) {
          if (
            lastMobileDrill?.kind === "app" &&
            normalizeChatSidebarProvider(lastMobileDrill.provider) ===
              normalizeChatSidebarProvider(current.provider)
          ) {
            lastMobileDrill = null
          }
          setSidebarDrill(null)
        }
        return
      }
      if (!lastMobileDrill) return
      if (
        lastMobileDrill.kind === "app" &&
        !isAppDrillProviderAvailable(lastMobileDrill.provider)
      ) {
        lastMobileDrill = null
        return
      }
      setSidebarDrill(lastMobileDrill)
    }

    const reopenSidebarFromHistory = (prepare: () => void): void => {
      if (!hasBlockingSurfaceLeaveGuard()) {
        prepare()
        openSidebar(undefined, { fromHistory: true })
        return
      }
      if (
        afterPendingSurfaceLeave(
          () => {
            if (!isDesktop() && sidebarShown() && !sidebarOpen()) {
              prepare()
              openSidebar(undefined, { fromHistory: true })
            }
          },
          () => {
            if (
              !isDesktop() &&
              !sidebarOpen() &&
              isMobileSidebarHistoryState(window.history.state)
            ) {
              pushMobileStageHistoryEntry()
            }
          }
        )
      ) {
        // Router owns this URL-changing Back; once its deferred leave is
        // approved and retried, open the mobile sidebar without re-popping.
        return
      }
      // Same-URL Back (no router useBeforeLeave) with a blocking guard:
      // restore the stage entry so a later Back retries instead of leaving the
      // app, and defer opening the mobile sidebar through the guard.
      pushMobileStageHistoryEntry()
      deferSurfaceLeave(() => {
        if (!isDesktop() && sidebarShown() && !sidebarOpen()) {
          prepare()
          openSidebar()
        }
      })
    }

    const onPopState = () => {
      if (isDesktop() || !sidebarShown()) return
      const state = window.history.state
      if (isMobileHomeHistoryState(state)) {
        if (reopenStageAfterPop) {
          pendingProgrammaticStagePop = false
          pendingProgrammaticDrillPop = false
          reopenStageAfterPop = false
          reopenDrillAfterPop = false
          if (!sidebarOpen() && mainSurface() !== "settings") {
            pushMobileStageHistoryEntry()
          }
          return
        }
        if (reopenDrillAfterPop) {
          pendingProgrammaticStagePop = false
          pendingProgrammaticDrillPop = false
          reopenDrillAfterPop = false
          if (sidebarOpen() && (sidebarDrill() || codeListOpen())) {
            pushMobileDrillHistoryEntry()
          }
          return
        }
        if (pendingProgrammaticDrillPop) {
          pendingProgrammaticDrillPop = false
          return
        }
        if (pendingProgrammaticStagePop) {
          pendingProgrammaticStagePop = false
          return
        }
        if (sidebarOpen()) {
          if (codeListOpen()) setReturningToAgents(true)
          if (sidebarDrill()) {
            setSidebarDrill(null)
          }
        } else {
          reopenSidebarFromHistory(() => {
            if (sidebarDrill()) setSidebarDrill(null)
          })
        }
        return
      }
      if (isMobileDrillHistoryState(state)) {
        if (reopenStageAfterPop) {
          pendingProgrammaticStagePop = false
          reopenStageAfterPop = false
          if (!sidebarOpen() && mainSurface() !== "settings") {
            pushMobileStageHistoryEntry()
          }
          return
        }
        if (pendingProgrammaticStagePop) {
          pendingProgrammaticStagePop = false
          reopenDrillAfterPop = false
          if (sidebarOpen() && !sidebarDrill()) {
            pendingProgrammaticDrillPop = true
            window.history.back()
          }
          return
        }
        if (sidebarOpen()) {
          restoreLastMobileDrillIfAvailable()
        } else {
          reopenSidebarFromHistory(restoreLastMobileDrillIfAvailable)
        }
        return
      }
      pendingProgrammaticStagePop = false
      pendingProgrammaticDrillPop = false
      reopenStageAfterPop = false
      reopenDrillAfterPop = false
      if (sidebarOpen()) {
        closeSidebar({ fromHistory: true })
      }
    }
    window.addEventListener("popstate", onPopState)
    onCleanup(() => {
      window.removeEventListener("popstate", onPopState)
      setMobileHomeOpen(false)
      setMobileNavDisabledForDesktop(false)
    })
  }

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
  // while nothing on V2 listened for them. Switch model and Focus chat input
  // live on in SendMessage.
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
  // An open Space palette, from here or from a settings page, closes itself on
  // the same keys (SpaceSwitcherDialog).
  createHotkey(
    () => registerableKeyboardShortcut("switch-workspace"),
    (event: KeyboardEvent) => {
      if (event.repeat || document.querySelector("[data-space-palette]")) return
      if (!chrome.shows("workspace")) return
      setQuickSearchOpen(false)
      setSpacePaletteOpen(true)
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
  const androidRenderingStability = useFeature(FLAG_ANDROID_RENDERING_STABILITY)
  createEffect(androidRenderingStability, (enabled) => {
    setAndroidRenderingStabilityEnabled(enabled)
  })
  onCleanup(() => setAndroidRenderingStabilityEnabled(false))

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
    setMobileHomeOpen(false)
    setRightSidebarOpen(false)
  })

  return (
    <ShellNavigationContext
      value={{
        openSidebar,
        sidebarOpen,
        // Also bound straight to onClick, so a click event can arrive here.
        openQuickSearch: (query?: unknown) =>
          openQuickSearch(
            "sidebar",
            false,
            typeof query === "string" ? query : undefined
          ),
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
            // Folded by the person (not held back by onboarding): the pane
            // becomes an icon rail rather than taking no width.
            "is-desktop-icon-rail":
              isDesktop() && desktopSidebarCollapsed() && sidebarShown(),
            "is-desktop-sidebar-resizing": desktopSidebarResizing(),
            "is-mobile-sidebar-dragging": sidebarDragging(),
            "is-mobile-sidebar-open": sidebarOpen(),
            "is-onboarding-no-sidebar": isDesktop() && !sidebarShown(),
            "is-onboarding-revealing-sidebar": chrome.revealing("sidebar"),
          },
        ]}
        style={{
          ...(desktopSidebarTrackWidth() === null
            ? {}
            : {
                "--app-desktop-sidebar-width": `${desktopSidebarTrackWidth()}px`,
              }),
        }}
        data-app-shell="v2"
        data-sidebar-proto={proto && !isDesktop() ? proto : undefined}
      >
        {/* Skip links set aria-current="false" on purpose. The router marks
            every plain anchor whose href resolves to the current location as
            aria-current="page", and a hash-only href always does, so screen
            readers announced "Skip to main content, current page" (DITTO-4081).
            The router never overwrites an aria-current the author set. */}
        <a
          href="#main-content"
          class="skip-link"
          aria-current="false"
          aria-hidden={sidebarMounted() ? "true" : undefined}
          tabindex={sidebarMounted() ? -1 : undefined}
          onClick={(event) => {
            event.preventDefault()
            chatMain?.focus()
          }}
        >
          <T>Skip to main content</T>
        </a>
        <Show when={conversationSurface()}>
          <a
            href="#chat-composer"
            class="skip-link skip-link-composer"
            aria-current="false"
            aria-hidden={sidebarMounted() ? "true" : undefined}
            tabindex={sidebarMounted() ? -1 : undefined}
            onClick={(event) => {
              event.preventDefault()
              const root = chatMain ?? document
              const isRenderedVisible = (element: HTMLElement) => {
                if (
                  !element.isConnected ||
                  element.closest('[aria-hidden="true"], [inert], [hidden]')
                ) {
                  return false
                }
                let current: HTMLElement | null = element
                while (current) {
                  const style = window.getComputedStyle(current)
                  if (
                    style.display === "none" ||
                    style.visibility === "hidden"
                  ) {
                    return false
                  }
                  current = current.parentElement
                }
                return true
              }
              const composerInput = root.querySelector<HTMLElement>(
                '[data-testid="chat-composer-textarea"]'
              )
              if (
                composerInput &&
                !composerInput.matches(
                  ":disabled, [aria-readonly='true'], [contenteditable='false']"
                ) &&
                isRenderedVisible(composerInput)
              ) {
                composerInput.focus()
                if (document.activeElement === composerInput) return
              }
              const usageCard = root.querySelector<HTMLElement>(
                '[data-testid="composer-usage-limit-card"]'
              )
              const usageTarget =
                usageCard?.querySelector<HTMLElement>(
                  "button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"
                ) ?? usageCard
              if (usageTarget && isRenderedVisible(usageTarget)) {
                usageTarget.focus()
                if (document.activeElement === usageTarget) return
              }
              chatMain?.focus()
            }}
          >
            <T>Skip to message input</T>
          </a>
        </Show>

        <Show when={isDesktop() && sidebarShown()}>
          {/* Codex/ChatGPT desktop: the sidebar button lives in the top bar
              and never moves. It folds the pane to an icon rail, which
              carries Search, New chat, the launcher and the agents.
              It comes before the sidebar so that Tab reaches it first, as
              it looks on screen (DITTO-4084). */}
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
              onKeyDown={(event) => {
                // Dismissing Search can return focus here before Enter is released.
                if (
                  event.key === "Enter" &&
                  event.repeat &&
                  !isComposingKey(event)
                )
                  event.preventDefault()
              }}
              onClick={toggleDesktopSidebar}
            >
              <BrandIcon name="sidebar" />
            </button>
          </div>
        </Show>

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
              rail={foldedToolsMounted() && sidebarShown()}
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

        <Show when={proto && !isDesktop() && sidebarShown() ? proto : null}>
          {(variant) => (
            <SidebarPrototype
              variant={variant()}
              open={protoOpen()}
              settled={protoSettled()}
              onClose={() => showProto(false)}
              onSearch={() => {
                showProto(false)
                openQuickSearch("header")
              }}
            />
          )}
        </Show>

        <Show when={sidebarMounted()}>
          <MobileSidebar
            returningToAgents={returningToAgents()}
            onLeaveCodeList={() => setReturningToAgents(true)}
            open={sidebarOpen()}
            instant={sidebarInstantOpen()}
            dragOffset={sidebarDragOffset()}
            onClose={() => closeSidebar()}
          />
        </Show>

        <div
          ref={(el) => {
            stage = el
          }}
          class="shell-stage"
          data-resized={panelWidth() ? "true" : undefined}
          data-docked={panelBesidePage() ? "true" : undefined}
          data-floating={
            floating() ? (minimized() ? "mini" : "open") : undefined
          }
          data-chat-yielded={chatYielded() ? "true" : undefined}
          data-computer-dock={computerDock()?.side}
          style={{
            "padding-right": stageRightInset()
              ? `${stageRightInset()}px`
              : undefined,
            "--computer-dock-height":
              computerDock()?.side === "top"
                ? `${computerDock()?.size}px`
                : undefined,
            "--details-size": panelWidth() ? `${panelWidth()}px` : undefined,
            "--app-mobile-sidebar-drag-offset": `${sidebarDragOffset()}px`,
          }}
          aria-hidden={sidebarMounted() ? "true" : undefined}
          inert={
            sidebarMounted() || (protoSettled() && proto !== "rail")
              ? true
              : undefined
          }
        >
          <ShellHeader
            docked={docked()}
            fullScreenDetails={fullScreenDetails()}
            available={stageWidth()}
            resizePanel={setPanelWidth}
            isDesktop={isDesktop()}
            stageInert={sidebarMounted()}
            showSidebarTrigger={!isDesktop() && sidebarShown()}
            onToggleDesktopSidebar={toggleDesktopSidebar}
            quickSearchOpen={quickSearchOpen()}
            quickSearchChatsOnly={quickSearchChatsOnly()}
            onOpenQuickSearch={() => openQuickSearch("header")}
            onOpenChatHistory={() => openQuickSearch("header", true)}
            onCloseQuickSearch={() => setQuickSearchOpen(false)}
            onDismissQuickSearch={dismissQuickSearch}
          />
          <main
            ref={(el) => {
              chatMain = el
            }}
            id="main-content"
            class="main-content"
            tabindex="-1"
            style={floatingDrag.style()}
            data-dragging={floatingDrag.dragging() ? "true" : undefined}
            inert={chatYielded() ? true : undefined}
          >
            <Show when={floating()}>
              <button
                type="button"
                class="floating-chat-toggle"
                aria-expanded={!minimized() ? "true" : "false"}
                aria-label={
                  minimized() ? t(msg("Open chat")) : t(msg("Minimize chat"))
                }
                title={t(msg("Drag to move. Arrow keys move it too."))}
                {...floatingDrag.handlers}
                onClick={() => {
                  if (floatingDrag.consumeClick()) return
                  setMinimized(!minimized())
                }}
              >
                {minimized() ? (
                  <MessageCircle size={17} />
                ) : (
                  <Minus size={17} />
                )}{" "}
                <T>Chat</T>
              </button>
            </Show>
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
            <div class="shell-main-layer" inert={floating() && minimized()}>
              <Loading fallback={<SurfaceSkeleton />}>
                <Show when={chatShown()}>{props.chatFeed}</Show>
              </Loading>
            </div>
          </main>
          <Show when={showDockedLocalBrowser()}>
            <Loading fallback={null}>
              <DockedLocalBrowser
                expanded={fullBrowser()}
                nativeChat={Boolean(nativeChat())}
                compactChat={minimized()}
                onExpand={conversationSurface() ? setBrowserFull : undefined}
              />
            </Loading>
          </Show>
        </div>

        <Show when={sidebarOpen()}>
          <button
            type="button"
            class="sidebar-stage-dismiss"
            data-testid="sidebar-stage-dismiss"
            aria-hidden="true"
            tabindex="-1"
            onClick={() => closeSidebar()}
            onPointerDown={beginSidebarCloseGesture}
            onPointerMove={updateSidebarCloseGesture}
            onPointerUp={finishSidebarCloseGesture}
            onPointerCancel={finishSidebarCloseGesture}
            onLostPointerCapture={finishSidebarCloseGesture}
          />
        </Show>
      </div>
      <FileSuggestionsReviewDialog />
      <Show when={spacePaletteOpen()}>
        <OptionalLazyBoundary name="SpaceSwitcherDialog">
          <Loading fallback={null}>
            <SpaceSwitcherDialog
              announce
              onClose={() => setSpacePaletteOpen(false)}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
      <Show when={customizeAgentTarget()}>
        <CustomizeAgentModal />
      </Show>
      <Show when={moveAgentTarget()}>
        <MoveAgentModalHost />
      </Show>
      <Show when={agentActionTarget()}>
        <Loading fallback={null}>
          <AgentActionModalHost />
        </Loading>
      </Show>
    </ShellNavigationContext>
  )
}

function desktopShowsContextPane(): boolean {
  return true
}

function DesktopSidebarBoundary(props: {
  collapsed: boolean
  rail: boolean
  onToggle: () => void
}) {
  return (
    <Loading fallback={<div class="studio-sidebar" aria-busy="true" />}>
      <StudioSidebar
        collapsed={props.collapsed}
        rail={props.rail}
        onToggle={props.onToggle}
      />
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

function ShellHeader(props: {
  docked: boolean
  fullScreenDetails: boolean
  available: number
  resizePanel: (width: number | undefined) => void
  isDesktop: boolean
  stageInert: boolean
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
  const graph = useActiveGraphState()
  const activeKgID = createMemo(() =>
    graph().ready ? graph().kgID : undefined
  )
  const chatSpace = createMemo(() => {
    if (mainSurface() !== "chat" && mainSurface() !== "new-chat") return ""
    const space = graph()
    return space.status === "resolved"
      ? t(msg("Space: {{name}}"), { name: space.label })
      : ""
  })
  let headerRef: HTMLElement | undefined
  const headerSearchOpen = () => props.quickSearchOpen
  let agentMenuTrigger: HTMLButtonElement | undefined
  const isThread = () => mainSurface() === "chat"
  const contextDrawerOpen = () =>
    ["chat", "new-chat", "temporary"].includes(mainSurface()) &&
    rightSidebarOpen()
  // A file opened straight from a message stays under the bar, by its chat.
  const detailsFillScreen = () =>
    props.fullScreenDetails &&
    !(rightSidebarDirectPreview() && !!directory.previewTarget())
  useMessageBack(() => contextDrawerOpen() && detailsFillScreen())
  const [contextMounted, setContextMounted] = createSignal(contextDrawerOpen())
  let contextPanel: HTMLElement | undefined
  let contextTrigger: HTMLButtonElement | undefined
  let contextCloseTimer: ReturnType<typeof setTimeout> | undefined
  let contextReturnFocus: HTMLElement | null = null
  let contextWasOpen = false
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
    const wasOpen = contextWasOpen
    contextWasOpen = open
    if (open) {
      contextReturnFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      toggleNotificationsPopover(false)
      props.onCloseQuickSearch()
      setContextMounted(true)
      queueMicrotask(() => {
        if (
          contextDrawerOpen() &&
          contextPanel &&
          !contextPanel.contains(document.activeElement)
        )
          contextPanel.focus({ preventScroll: true })
      })
    } else {
      setRightSidebarFullscreen(false)
      setRightSidebarDirectPreview(false)
      const previewOpener = takeDirectPreviewOpener()
      // Only a drawer that was open has focus to give back. This also runs once
      // at startup, where it would put a focus ring on the title.
      const hadFocus =
        wasOpen &&
        (contextPanel?.contains(document.activeElement) ||
          !document.activeElement ||
          document.activeElement === document.body ||
          document.activeElement === document.documentElement)
      queueMicrotask(() => {
        if (
          !hadFocus ||
          contextDrawerOpen() ||
          headerSearchOpen() ||
          notificationsPopoverOpen()
        )
          return
        if (
          document.activeElement !== document.body &&
          !contextPanel?.contains(document.activeElement)
        )
          return
        const target =
          previewOpener && isFilePreviewReturnFocusAvailable(previewOpener)
            ? previewOpener
            : contextReturnFocus === contextTrigger &&
                contextTrigger?.isConnected
              ? contextTrigger
              : compactAgentHeader() && agentMenuTrigger?.isConnected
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
    // Menus, popovers, sheets and dialogs render in portals outside this
    // drawer. Treat them as owned overlays so interacting with Share, Link,
    // View, Details, Delete or toasts never dismisses the artifact viewer.
    const OWNED_OVERLAY_SELECTOR =
      "[role='dialog'], [role='alertdialog'], [data-modal-root], [data-slot='popover-content'], .share-popover, .doc-menu, .doc-link-popover, .doc-shortcuts-popover, .document-outline-popover, .sheet-overlay, [data-sonner-toaster], #v2-top-drawer-root .top-drawer-peek"
    const OPEN_PORTALLED_OVERLAY_SELECTOR =
      "[data-slot='popover-content'], .share-popover, .doc-menu, .doc-link-popover, .doc-shortcuts-popover, .document-outline-popover, .sheet-overlay, #v2-top-drawer-root [role='dialog']:not([aria-hidden='true']):not([inert]), #v2-top-drawer-root [role='alertdialog']:not([aria-hidden='true']):not([inert])"
    const ownsMenu = (target: Element) => {
      const menu = target.closest("[role='menu'], [role='listbox']")
      return (menu?.getAttribute("aria-labelledby")?.split(/\s+/) ?? []).some(
        (id) => contextPanel?.contains(document.getElementById(id))
      )
    }
    const outside = (event: PointerEvent) => {
      if (props.docked || rightSidebarFullscreen()) return
      const target = event.target
      if (
        !(target instanceof Element) ||
        contextPanel?.contains(target) ||
        ownsMenu(target) ||
        contextTrigger?.contains(target)
      )
        return
      // Header controls switch drawers as one transaction on click.
      if (target.closest(`.shell-header, ${OWNED_OVERLAY_SELECTOR}`)) return
      closeContextDrawer()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return
      if (
        rightSidebarFullscreen() &&
        !directory.previewTarget() &&
        !document.querySelector(OPEN_PORTALLED_OVERLAY_SELECTOR)
      ) {
        event.preventDefault()
        setRightSidebarFullscreen(false)
        return
      }
      // Fullscreen preview, open portalled overlays (e.g. Share popover opened
      // from the More menu before focus enters it), and inner sub-layers own
      // Escape before the drawer itself closes.
      if (
        rightSidebarFullscreen() ||
        document.querySelector(OPEN_PORTALLED_OVERLAY_SELECTOR) ||
        contextPanel?.querySelector(
          ".preview-actions-drawer, .preview-rename, .doc-search-panel, .document-workspace.is-outline-narrow.is-outline-open"
        )
      )
        return
      if (
        event.target instanceof Element &&
        (ownsMenu(event.target) || event.target.closest(OWNED_OVERLAY_SELECTOR))
      )
        return
      event.preventDefault()
      if (directory.previewTarget() && !rightSidebarDirectPreview()) {
        const backButton = contextPanel?.querySelector<HTMLButtonElement>(
          ".file-preview .preview-back"
        )
        if (backButton) {
          backButton.click()
        } else {
          runAfterSurfaceLeave(() => {
            setRightSidebarFullscreen(false)
            setRightSidebarDirectPreview(false)
            directory.showList()
            setRightPaneTab("files")
            setRightSidebarOpen(true)
          })
        }
        return
      }
      closeContextDrawer()
    }
    const tabTrap = (event: KeyboardEvent) => {
      if (
        props.docked ||
        event.key !== "Tab" ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !(directory.previewTarget() || detailsFillScreen()) ||
        rightSidebarFullscreen() ||
        !contextPanel
      )
        return
      if (
        document.querySelector(OPEN_PORTALLED_OVERLAY_SELECTOR) ||
        (event.target instanceof Element &&
          (ownsMenu(event.target) ||
            event.target.closest(OWNED_OVERLAY_SELECTOR)))
      )
        return
      const previewScope =
        contextPanel.querySelector<HTMLElement>(".file-preview") ?? contextPanel
      const active = document.activeElement
      if (!(active instanceof Node) || !previewScope.contains(active)) return
      const focusable = Array.from(
        previewScope.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => {
        const collapsed = el.closest("details:not([open])")
        return (
          el.tabIndex >= 0 &&
          !el.closest("[hidden], [inert]") &&
          (!collapsed || el === collapsed.querySelector(":scope > summary")) &&
          el.getClientRects().length > 0
        )
      })
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (event.shiftKey) {
        if (active === first || active === previewScope) {
          event.preventDefault()
          last.focus({ preventScroll: true })
        }
      } else if (active === last) {
        event.preventDefault()
        first.focus({ preventScroll: true })
      }
    }
    const leaveFocus = (event: FocusEvent) => {
      if (props.docked || rightSidebarFullscreen() || directory.previewTarget())
        return
      const target = event.target
      if (
        !(target instanceof Element) ||
        contextPanel?.contains(target) ||
        ownsMenu(target) ||
        headerRef?.contains(target)
      )
        return
      if (
        target.closest(`[data-clipboard-fallback], ${OWNED_OVERLAY_SELECTOR}`)
      )
        return
      closeContextDrawer()
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    document.addEventListener("keydown", tabTrap)
    document.addEventListener("focusin", leaveFocus)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", escape)
      document.removeEventListener("keydown", tabTrap)
      document.removeEventListener("focusin", leaveFocus)
    }
  })
  // The desktop details pane stops 12px above the composer it would otherwise
  // cover, so the message input stays whole and usable while it is open: one
  // line, a long draft or the context row (NoticeCard docks the same way).
  // Its height is measured, not derived from 100dvh, so it agrees with the
  // composer's own measured edge.
  createEffect(
    () => props.isDesktop && !props.docked && contextMounted(),
    (active) => {
      const pane = contextPanel
      if (!active || !pane) return
      let frame = 0
      let observed: Element | null = null
      const resize =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(() => schedule())
      // The bar's width moves the pane and the composer together (the
      // sidebar folding, say) without resizing either; observe the pane too
      // so widening for a file preview re-checks composer overlap.
      if (headerRef) resize?.observe(headerRef)
      resize?.observe(pane)
      const measure = () => {
        frame = 0
        const composer = document.querySelector(".composer-shell-root")
        if (composer !== observed) {
          if (observed) resize?.unobserve(observed)
          if (composer) resize?.observe(composer)
          observed = composer
        }
        const paneBox = pane.getBoundingClientRect()
        const box = composer?.getBoundingClientRect()
        // Only stop above a bottom-docked composer; a vertically centred
        // empty-chat composer would crush the pane into the top half.
        const bottomDocked = !!box && window.innerHeight - box.bottom < 160
        const overlaps =
          bottomDocked &&
          box.bottom > 0 &&
          box.top < window.innerHeight &&
          box.right > paneBox.left
        const limit = overlaps
          ? Math.max(box.top, 0) - 12
          : window.innerHeight - 12
        pane.style.setProperty(
          "--app-details-height",
          `${Math.max(0, Math.round(limit - paneBox.top))}px`
        )
      }
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(measure)
      }
      // The composer's own size changes and window resizes move its edge.
      // A composer replaced while the pane stays open (a remount, or one
      // that mounts after the pane) is picked up from the DOM. Other churn,
      // such as a streaming reply, costs one check and no measurement, and
      // while no composer is mounted only the added nodes are searched.
      const addsComposer = (records: MutationRecord[]) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (
              node instanceof Element &&
              (node.matches(".composer-shell-root") ||
                node.querySelector(".composer-shell-root"))
            )
              return true
        return false
      }
      const mutations = new MutationObserver((records) => {
        if (observed ? !observed.isConnected : addsComposer(records)) schedule()
      })
      mutations.observe(document.body, { childList: true, subtree: true })
      window.addEventListener("resize", schedule)
      measure()
      return () => {
        cancelAnimationFrame(frame)
        mutations.disconnect()
        resize?.disconnect()
        window.removeEventListener("resize", schedule)
        pane.style.removeProperty("--app-details-height")
      }
    }
  )
  // On mobile, attached header drawers (Chat details and Notifications) hang
  // directly below the bar. Keep their max-height 12px above a bottom-docked
  // composer so they do not overlap the input on short or keyboard-open screens.
  createEffect(
    () => !props.isDesktop && (contextMounted() || notificationsPopoverOpen()),
    (active) => {
      const header = headerRef
      if (!active || !header) return
      let frame = 0
      let observed: Element | null = null
      const resize =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(() => schedule())
      resize?.observe(header)
      const measure = () => {
        frame = 0
        const composer = document.querySelector(".composer-shell-root")
        if (composer !== observed) {
          if (observed) resize?.unobserve(observed)
          if (composer) resize?.observe(composer)
          observed = composer
        }
        const visualViewport = window.visualViewport
        const viewportTop = visualViewport?.offsetTop ?? 0
        const viewportBottom =
          viewportTop + (visualViewport?.height ?? window.innerHeight)
        const headerBox = header.getBoundingClientRect()
        const drawerTop = Math.max(0, headerBox.bottom - 5)
        const box = composer?.getBoundingClientRect()
        const bottomDocked = !!box && viewportBottom - box.bottom < 160
        const overlaps =
          bottomDocked && box.bottom > viewportTop && box.top < viewportBottom
        const limit = overlaps
          ? Math.max(box.top, viewportTop) - 12
          : viewportBottom - 12
        header.style.setProperty(
          "--app-header-drawer-max-height",
          `${Math.max(0, Math.round(limit - drawerTop))}px`
        )
        // Full-screen details keep their last rows above the keyboard.
        const zoomed = (visualViewport?.scale ?? 1) > 1.01
        header.style.setProperty(
          "--app-details-keyboard-inset",
          `${zoomed ? 0 : Math.max(0, Math.round(window.innerHeight - viewportBottom))}px`
        )
      }
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(measure)
      }
      const addsComposer = (records: MutationRecord[]) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (
              node instanceof Element &&
              (node.matches(".composer-shell-root") ||
                node.querySelector(".composer-shell-root"))
            )
              return true
        return false
      }
      const mutations = new MutationObserver((records) => {
        if (observed ? !observed.isConnected : addsComposer(records)) schedule()
      })
      mutations.observe(document.body, { childList: true, subtree: true })
      const visual = window.visualViewport
      window.addEventListener("resize", schedule)
      visual?.addEventListener("resize", schedule)
      visual?.addEventListener("scroll", schedule)
      measure()
      return () => {
        cancelAnimationFrame(frame)
        mutations.disconnect()
        resize?.disconnect()
        window.removeEventListener("resize", schedule)
        visual?.removeEventListener("resize", schedule)
        visual?.removeEventListener("scroll", schedule)
        header.style.removeProperty("--app-header-drawer-max-height")
        header.style.removeProperty("--app-details-keyboard-inset")
      }
    }
  )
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
  const openChatSearch = () => {
    if (directory.previewTarget()) directory.showList()
    requestChatSearch()
    if (!rightSidebarOpen()) toggleContextPane(directory.showList)
  }
  // The top bar keeps only the notification bell, so chat search is reached
  // from Chat details or this shortcut. It stays live while typing, and it
  // replaces the browser's find-in-page only inside a chat.
  createHotkey(
    () => registerableKeyboardShortcut("search-this-chat"),
    () => openChatSearch(),
    () => ({
      enabled: !props.stageInert && isThread() && chrome.shows("chat-tools"),
      ignoreInputs: false,
    })
  )
  // A connector chat is named by its own room or contact, not the bridge bot
  // that carries it ("Telegram"); only Ditto's own bots lead the header.
  const activeBot = createMemo(() =>
    isThread() && !connectorSession()
      ? activeBotFor(activeThreadId(), sessions(), sidebarAgents())
      : undefined
  )
  // Show Main Ditto's custom Pixel avatar in the header when the user picked
  // one; default Main Ditto keeps the sculptural AppMark.
  const customizedMainBot = createMemo(() => {
    if (!isThread() || connectorSession() || activeBot()) return undefined
    const threadId = activeThreadId()
    const scopeKg = activeKgID() || ""
    const main = sidebarAgents().find(
      (agent) =>
        (agent.kgId || "") === scopeKg &&
        (agent.kind === "main" || (!!scopeKg && agent.id === `main:${scopeKg}`))
    )
    if (!main || !storedPixelLook(main.metadata.avatar)) return undefined
    const matchesMainThread =
      !threadId ||
      (scopeKg ? threadId === `main:${scopeKg}` : threadId === "main") ||
      isBotMainThread(main, threadId)
    return matchesMainThread ? main : undefined
  })
  const reviewingPR = () =>
    mainSurface() === "chat" &&
    !!activeThreadId() &&
    activePersonalPRThreadId() === activeThreadId()
  const headerTitle = createMemo(() => {
    if (reviewingPR()) return t(msg("PR discussion"))
    if (localHeaderSession()) return localHeaderSession()!.title
    const surface = mainSurface()
    if (surface === "agent-tasks" && agentTasksView() === "code")
      return t(msg("Code"))
    // The memory list and graph live under /files, but the Launcher and the
    // page itself call them Memories (DITTO-1789, DITTO-4209).
    if (surface === "files" && filesMemoryView() !== "closed")
      return t(msg("Memories"))
    if (surface !== "chat") {
      return t(
        {
          "agent-tasks": msg("Tasks"),
          browser: msg("Browser"),
          files: msg("Library"),
          studio: msg("Studio"),
          friends: msg("Friends"),
          memories: msg("Memories"),
          "new-chat": msg("Chats"),
          temporary: msg("Temporary chat"),
          todos: msg("To-dos"),
          // Desktop renders SettingsHeaderSwitcher instead.
          settings: msg("Settings"),
          // Not "Archive": as a button label, that is translated as a verb.
          archived: msg("Archived"),
        }[surface]
      )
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
    const label =
      distinctBotLabel(bot.id, sidebarAgents(), "", t(msg("Ditto"))) ?? bot.name
    return isBotMainThread(bot, id) || threadTitle === bot.name
      ? label
      : `${label} · ${threadTitle}`
  })

  // Every view names the browser tab too (WCAG 2.4.2), so tabs, history,
  // bookmarks and screen readers can tell an agent chat from Settings.
  const documentTitle = createMemo(() => {
    const surface = mainSurface()
    const libraryList = surface === "files" && filesMemoryView() === "closed"
    const libraryTab = libraryList
      ? FILE_CATEGORIES.find((item) => item.id === filesRouteState().category)
      : undefined
    const subject = activeSubjectData()
    return shellDocumentTitle({
      surface,
      headerTitle: headerTitle(),
      settingsTabTitle:
        surface === "settings"
          ? t(settingsHeadingForTab(settingsSurfaceTab()))
          : "",
      settingsLabel: t(msg("Settings")),
      libraryTabLabel: libraryTab ? t(libraryTab.label) : undefined,
      memoriesLabel:
        surface === "files" && !libraryList ? t(msg("Memories")) : undefined,
      subjectName:
        surface === "memories" && memoriesTab() === "subjects" && subject?.id
          ? subject.name
          : undefined,
    })
  })
  createEffect(documentTitle, (title) => {
    if (document.title !== title) document.title = title
  })
  onCleanup(() => {
    document.title = DEFAULT_DOCUMENT_TITLE
  })

  // Settings names its section in the bar, as its switcher.
  const configurationSpace = () => mainSurface() === "settings"

  const configurationExitLabel = () =>
    t(msg("Back to {{surface}}"), {
      surface: t(settingsReturnLabel(settingsReturnSurface())),
    })

  createEffect(
    () =>
      headerSearchOpen() || (contextDrawerOpen() && !directory.previewTarget()),
    (busy) => {
      setTopDrawerHeaderBusy(busy)
    }
  )
  onCleanup(() => setTopDrawerHeaderBusy(false))
  const headerDrawerLayout = () =>
    headerSearchOpen()
      ? "search"
      : notificationsPopoverOpen()
        ? props.docked && props.isDesktop
          ? "notifications-docked"
          : "notifications"
        : contextDrawerOpen()
          ? "context"
          : "idle"

  createEffect(headerSearchOpen, (searchOpen) => {
    if (searchOpen) toggleNotificationsPopover(false)
  })
  // The agent name in the middle of the bar is the details button (Grok
  // Bot's pattern). The info icon inside it says that it opens something.
  const detailsFromTitle = () => isThread() && chrome.shows("chat-tools")
  const toggleDetails = (
    event: MouseEvent & { currentTarget: HTMLElement }
  ) => {
    event.currentTarget.focus({ preventScroll: true })
    if (!rightSidebarOpen() && directory.previewTarget()) {
      runAfterSurfaceLeave(() => {
        directory.showList()
        toggleContextPane(directory.showList)
      })
      return
    }
    toggleContextPane(directory.showList)
  }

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

  const titleText = () => (
    <span class="studio-header-title">
      {headerTitle()}
      <Show when={chatSpace()}>
        <span class="chat-space-label" title={chatSpace()}>
          {chatSpace()}
        </span>
      </Show>
    </span>
  )
  const titleLogo = () => (
    <Show when={isThread() || localHeaderSession()}>
      <span class="studio-chat-logo" aria-hidden="true">
        <Show
          when={connectorSession()}
          fallback={
            <Show
              when={activeBot() ?? customizedMainBot()}
              fallback={<AppMark size={24} />}
            >
              {(bot) => <AgentAvatar agent={bot()} size={24} active />}
            </Show>
          }
        >
          {(session) => {
            const provider = session().metadata?.provider?.toLowerCase()
            const discordAvatar =
              provider === "discord"
                ? externalChatAvatarSource(session())
                : undefined
            return (
              <Show
                when={provider === "groupme"}
                fallback={
                  <Show
                    when={discordAvatar?.photo ? discordAvatar : undefined}
                    fallback={
                      <ConnectorLogo
                        logoKey={session().metadata?.logoKey}
                        provider={session().metadata?.provider}
                        size={24}
                      />
                    }
                  >
                    {(source) => (
                      <ExternalChatAvatar source={source()} size={24} />
                    )}
                  </Show>
                }
              >
                <GroupMeAvatar
                  source={session().metadata?.avatarUrl}
                  title={session().title ?? "GroupMe"}
                />
              </Show>
            )
          }}
        </Show>
      </span>
    </Show>
  )

  // Desktop groups these in one glass capsule; phones keep them as direct
  // children of the bar, which their compact layouts select on.
  const trailingControls = () => (
    <>
      <Show when={chrome.shows("navigation")}>
        <button
          type="button"
          class="studio-icon-button header-search-trigger"
          aria-label={t(msg("Search Ditto"))}
          title={t(msg("Search Ditto"))}
          aria-expanded={headerSearchOpen() ? "true" : "false"}
          onClick={props.onOpenQuickSearch}
        >
          <BrandIcon name="search" />
        </button>
      </Show>
      {/* Surfaces without a composer start live mode from here. */}
      <Show when={chrome.shows("tools")}>
        <LiveModeHeaderButton class="studio-icon-button header-live-mode" />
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
            toggleNotificationsPopover(false)
          }}
          onHistory={
            chrome.shows("navigation") ? props.onOpenChatHistory : undefined
          }
          onSearch={chrome.shows("chat-tools") ? openChatSearch : undefined}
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
    </>
  )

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
        <SetupEscapeButton />
        {/* The one exit from Settings on desktop: back to the chat (or page)
          it was opened from, as Escape does (ditto-app#2962). Phones leave
          Settings as they leave every page, by the arrow back to the agents
          below; two arrows side by side said nothing about which is which
          (DITTO-5142). */}
        <Show when={props.isDesktop && configurationSpace()}>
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
            aria-label={
              props.isDesktop
                ? t(msg("Expand sidebar"))
                : t(msg("Open app menu"))
            }
            aria-haspopup={props.isDesktop ? undefined : "dialog"}
            aria-expanded={
              (props.isDesktop ? false : shellNavigation.sidebarOpen())
                ? "true"
                : "false"
            }
            aria-controls={
              props.isDesktop ? "desktop-context-pane" : "mobile-sidebar"
            }
            // A dialog opened from the app menu outlives its trigger (the
            // menu closes as the dialog opens), so this is where its focus
            // returns (DITTO-3830).
            data-modal-return-focus-default="true"
            onKeyDown={(event) => {
              // Selecting an agent returns focus here before Enter is released.
              if (event.key === "Enter" && event.repeat) event.preventDefault()
            }}
            onClick={(event) =>
              props.isDesktop
                ? props.onToggleDesktopSidebar()
                : shellNavigation.openSidebar(event.currentTarget)
            }
          >
            {/* Phones: the agents list is home, so this is a way back to it. */}
            <Show
              when={!props.isDesktop && !reviewingPR() && !sidebarVariant()}
              fallback={<BrandIcon name="sidebar" />}
            >
              <ChevronLeft aria-hidden="true" />
            </Show>
          </button>
        </Show>
        <div class="studio-breadcrumbs">
          {/* The role changes in place: swapping the element would remount the
              details button and drop its focus. */}
          <div
            data-header-page-title
            role={pageHasHeading() ? undefined : "heading"}
            aria-level={pageHasHeading() ? undefined : 1}
          >
            <Show
              when={detailsFromTitle()}
              fallback={
                <>
                  {titleLogo()}
                  <Show
                    when={props.isDesktop && configurationSpace()}
                    fallback={
                      <>
                        {titleText()}
                        <Show
                          when={
                            localHeaderSession() &&
                            localHeaderSession()?.metadata?.provider !==
                              "discord" &&
                            localHeaderSession()?.metadata?.provider !==
                              "googlemessages"
                          }
                        >
                          <span class="ditto-local-badge">Local</span>
                        </Show>
                      </>
                    }
                  >
                    <SettingsHeaderSwitcher activeTab={settingsSurfaceTab()} />
                  </Show>
                </>
              }
            >
              <button
                type="button"
                ref={(element) => {
                  contextTrigger = element
                }}
                class="header-title-pill"
                data-testid="header-details-trigger"
                aria-label={
                  headerTitle()
                    ? t(msg("{{title}}, chat details"), {
                        title: [headerTitle(), chatSpace()]
                          .filter(Boolean)
                          .join(", "),
                      })
                    : t(msg("Chat details"))
                }
                title={t(msg("Chat details"))}
                aria-expanded={rightSidebarOpen() ? "true" : "false"}
                aria-controls="v2-context-right-pane"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.repeat)
                    event.preventDefault()
                }}
                onClick={toggleDetails}
              >
                {titleLogo()}
                {titleText()}
                <Show
                  when={
                    localHeaderSession() &&
                    localHeaderSession()?.metadata?.provider !== "discord" &&
                    localHeaderSession()?.metadata?.provider !==
                      "googlemessages"
                  }
                >
                  <span class="ditto-local-badge">Local</span>
                </Show>
                <Info class="header-title-info" size={15} aria-hidden="true" />
              </button>
            </Show>
          </div>
        </div>
      </div>
      <Show when={props.isDesktop} fallback={trailingControls()}>
        <div class="header-actions">{trailingControls()}</div>
      </Show>
      <Show when={contextMounted()}>
        <section
          ref={(element) => {
            contextPanel = element
          }}
          id="v2-context-right-pane"
          class="header-context-drawer"
          // Desktop shows details as a pane on the right (Grok Bot's
          // pattern); phones give it the whole screen.
          data-presentation={
            props.docked || props.isDesktop ? "side" : "drawer"
          }
          // Outlives the stage's own data-docked, so the panel leaves from
          // the place it was docked in.
          data-docked={props.docked ? "true" : undefined}
          data-file-preview={directory.previewTarget() ? "true" : undefined}
          data-fullscreen={
            rightSidebarFullscreen() || detailsFillScreen() ? "true" : undefined
          }
          data-fill-screen={detailsFillScreen() ? "true" : undefined}
          role="region"
          aria-label={
            rightSidebarDirectPreview() &&
            directory.previewTarget()?.inChatDetails
              ? t(msg("File preview"))
              : t(msg("Chat details"))
          }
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
            <Show when={props.docked}>
              <PanelDivider
                label={t(msg("Resize chat details"))}
                available={props.available}
                resize={props.resizePanel}
              />
            </Show>
            <ContextRightPane
              headerDrawer
              fullScreen={props.fullScreenDetails}
            />
          </Loading>
        </section>
      </Show>
      <OptionalLazyBoundary name="QuickSearch">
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
                      aria-label={t(msg("Close search"))}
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
            placeholder={
              props.quickSearchChatsOnly ? "Search chats…" : undefined
            }
            onClose={props.onCloseQuickSearch}
            onDismiss={props.onDismissQuickSearch}
          />
        </Loading>
      </OptionalLazyBoundary>
    </header>
  )
}
function MobileSidebar(props: {
  returningToAgents: boolean
  onLeaveCodeList: () => void
  onClose: () => void
  open: boolean
  instant?: boolean
  dragOffset: number
}) {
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
        { "is-closing": !props.open, "is-instant": !!props.instant },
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
        // The lowest layer: dialogs number themselves from 1, and any dialog
        // opened from here takes Escape and Tab first.
        data-modal-z-index="0"
        data-sidebar-state="app-menu"
        aria-label={t(msg("App menu"))}
        tabindex="-1"
        style={{ "--app-mobile-sidebar-drag-offset": `${props.dragOffset}px` }}
      >
        <MobileAppMenu
          returningToAgents={props.returningToAgents}
          onLeaveCodeList={props.onLeaveCodeList}
          onClose={props.onClose}
        />
      </div>
    </div>
  )
}
