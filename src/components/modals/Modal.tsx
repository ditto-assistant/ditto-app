import { queryData } from "@/lib/queryData"
import { Crown, Maximize2, Minimize2, X } from "lucide-solid"
import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import { Button } from "@/components/ui/button"
import { DrawerDialogContext } from "@/components/ui/dialog"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DEFAULT_MODAL_STATE, ModalId, useModal } from "@/hooks/useModal"
import { msg, T, useT, Var } from "@/i18n"
import { useUser } from "@/hooks/useUser"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { planTierDisplayName } from "@/lib/planTierNames"
import {
  acquireTopDrawerDialog,
  createTopDrawerDialogSlot,
  getTopDrawerPortalRoot,
} from "@/lib/topDrawer"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export interface ModalTab {
  id: string
  label: string
  content: JSX.Element
  customClass?: string
  minimumTier?: number
  icon?: JSX.Element
  /** Optional custom sales pitch shown on locked tabs */
  salesPitch?: JSX.Element
}

interface ModalProps {
  id: ModalId
  title: string
  children?: JSX.Element
  fullScreen?: boolean
  tabs?: ModalTab[]
  defaultTabId?: string
  onTabChange?: (tabId: string) => void
  icon?: JSX.Element
  useGradientTitle?: boolean
  headerLeftContent?: JSX.Element
  headerAfterTitleContent?: JSX.Element
  headerRightContent?: JSX.Element
  /** Optional immersive chrome; an undefined result keeps the normal header. */
  headerOverride?: (titleId: string, onClose: () => void) => JSX.Element
  notResizable?: boolean
  /** localStorage key for persisting the active tab across sessions */
  persistTabKey?: string
  /** If true, modal is centered with fixed size (no fullscreen, no resize) */
  fixedCentered?: boolean
  /** Initial/fixed size for the modal when not fullscreen */
  initialSize?: { width: number; height: number }
  /** Dock non-fullscreen modals on small screens instead of using desktop coordinates. */
  mobileDock?: "top" | "bottom"
  mobileDockSize?: string
  mobileDockBreakpoint?: string
  dockBackgroundInteractive?: boolean
  /** Allow background interaction for non-modal floating sheets. */
  backgroundInteractive?: boolean
  /** Render tabs as a persistent sidebar when viewport allows it. */
  sidebarTabs?: boolean
  /** Optional modal-specific close routine used by every dismissal affordance. */
  onRequestClose?: () => void
  /** Explicit opener when lazy content mounts after browser focus has moved. */
  returnFocusTo?: HTMLElement | null
  /**
   * The control to start on instead of the first one (Close). Not used on
   * touch screens, where focusing a field opens the on-screen keyboard.
   */
  initialFocus?: () => HTMLElement | null | undefined
}

const MIN_WIDTH = 280
const MIN_HEIGHT = 200

// Helper to get initial tab from localStorage or fallback
function getPersistedTab(
  persistKey: string | undefined,
  tabs: ModalTab[] | undefined,
  defaultTabId: string | undefined
): string | undefined {
  if (persistKey && tabs && tabs.length > 0) {
    try {
      const stored = localStorage.getItem(persistKey)
      if (stored && tabs.some((tab) => tab.id === stored)) {
        return stored
      }
    } catch {
      // localStorage not available
    }
  }
  return defaultTabId || (tabs && tabs.length > 0 ? tabs[0].id : undefined)
}

export default function Modal({
  id,
  title,
  children,
  fullScreen = true,
  tabs,
  defaultTabId,
  onTabChange,
  icon,
  useGradientTitle = true,
  headerLeftContent,
  headerAfterTitleContent,
  headerRightContent,
  headerOverride,
  notResizable = false,
  persistTabKey,
  fixedCentered = false,
  initialSize,
  mobileDock,
  mobileDockSize = "56dvh",
  mobileDockBreakpoint = "(max-width: 767px)",
  dockBackgroundInteractive = false,
  backgroundInteractive = false,
  sidebarTabs = false,
  onRequestClose,
  returnFocusTo,
  initialFocus,
}: ModalProps) {
  const t = useT()
  const {
    createBringToFrontHandler,
    createCloseHandler,
    getModalState,
    createOpenHandler,
  } = useModal()
  // Don't destructure - access properties directly to maintain SolidJS reactivity
  const userQuery = useUser()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let modalRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let tabsContainerRef: HTMLDivElement | undefined
  const [isDragging, setIsDragging] = createSignal(false)
  const [dragOffset, setDragOffset] = createSignal({ x: 0, y: 0 })
  const [position, setPosition] = createSignal({ x: 100, y: 100 })
  const [size, setSize] = createSignal(
    initialSize ?? { width: 250, height: 400 }
  )
  const initialIsSmallViewport =
    typeof window !== "undefined" &&
    window.matchMedia(mobileDockBreakpoint).matches
  // If fixedCentered, never start in fullscreen mode. If mobile docking is
  // active at mount, start docked so the conversation remains visible.
  const [isFullscreen, setIsFullscreen] = createSignal(
    fixedCentered
      ? false
      : mobileDock && initialIsSmallViewport
        ? false
        : fullScreen
  )
  const [fullscreenTouched, setFullscreenTouched] = createSignal(false)
  const [localTransform, setLocalTransform] = createSignal({ x: 0, y: 0 })
  const [isResizing, setIsResizing] = createSignal(false)
  const [resizeStart, setResizeStart] = createSignal({ x: 0, y: 0 })
  const [resizeEdge, setResizeEdge] = createSignal<string | null>(null)
  const [activeTabId, setActiveTabId] = createSignal<string | undefined>(
    getPersistedTab(persistTabKey, tabs, defaultTabId)
  )
  const [isSmallViewport, setIsSmallViewport] = createSignal(
    typeof window === "undefined"
      ? false
      : window.matchMedia(mobileDockBreakpoint).matches
  )
  const [prevInitialTabId, setPrevInitialTabId] = createSignal<
    string | undefined
  >(undefined)

  const defaultCloseModal = createCloseHandler(id)
  const closeModal = onRequestClose ?? defaultCloseModal
  const bringToFront = createBringToFrontHandler(id)
  const modalState = getModalState(id)
  const zIndex = modalState?.zIndex ?? DEFAULT_MODAL_STATE.zIndex
  const titleId = `modal-title-${id}`
  const usesTopDrawer =
    fixedCentered || id === ModalId.newAgent || id === ModalId.newThread

  const isDocked = () => !!mobileDock && isSmallViewport() && !isFullscreen()
  const allowsBackgroundInteraction = () =>
    backgroundInteractive || (dockBackgroundInteractive && isDocked())

  const drawerSlot = createTopDrawerDialogSlot()
  createEffect(
    () => !!modalState && usesTopDrawer,
    (active) => {
      if (active) drawerSlot.request()
      else drawerSlot.release()
    }
  )
  onCleanup(drawerSlot.release)
  onCleanup(
    onNotificationScopeReset(() => {
      drawerSlot.release()
      if (usesTopDrawer) defaultCloseModal()
    })
  )
  createEffect(
    () => usesTopDrawer && drawerSlot.isActive(),
    (active) => {
      if (!active) return
      return acquireTopDrawerDialog()
    }
  )

  onSettled(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia(mobileDockBreakpoint)
    const handleChange = () => setIsSmallViewport(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  })

  // The provider mounts a Modal only while it is open, but read the open
  // state reactively anyway so these effects stay correct if that changes.
  const isOpen = () => !!getModalState(id)
  let capturedOpener: HTMLElement | null = (() => {
    if (typeof document === "undefined") return null
    const active = document.activeElement
    return active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
      ? active
      : null
  })()
  createEffect(isOpen, (open) => {
    if (!open) {
      capturedOpener = null
      return
    }
    if (!capturedOpener && typeof document !== "undefined") {
      const active = document.activeElement
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement &&
        !modalRef?.contains(active)
      ) {
        capturedOpener = active
      }
    }
  })
  createEffect(
    () => ({
      open: isOpen(),
      touched: fullscreenTouched(),
      small: isSmallViewport(),
    }),
    ({ open, touched, small }) => {
      if (!open) {
        setFullscreenTouched(false)
        return
      }
      if (!mobileDock || touched) return
      setIsFullscreen(small ? false : fullScreen)
    }
  )

  // Update activeTabId when modal opens with an initialTabId
  onSettled(() => {
    if (
      modalState?.initialTabId &&
      modalState.initialTabId !== prevInitialTabId() &&
      tabs &&
      tabs.length > 0
    ) {
      const tabExists = tabs.some((tab) => tab.id === modalState.initialTabId)
      if (tabExists) {
        setPrevInitialTabId(modalState.initialTabId)
        setActiveTabId(modalState.initialTabId)
      }
    }
  })

  const handleStartDrag = (e: MouseEvent | TouchEvent) => {
    // Skip if target is a control element
    if ((e.target as HTMLElement).closest("[data-modal-control]")) return
    // Skip dragging for fixed centered and docked modals
    if (usesTopDrawer || isDocked()) {
      bringToFront()
      return
    }

    setIsDragging(true)
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY
    setDragOffset({ x: clientX - position().x, y: clientY - position().y })
    setLocalTransform({ x: 0, y: 0 })
    bringToFront()
  }

  const handleStartResize = (e: MouseEvent | TouchEvent, edge: string) => {
    if (notResizable || isFullscreen()) return

    setIsResizing(true)
    setResizeEdge(edge)
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY
    setResizeStart({ x: clientX, y: clientY })
    bringToFront()
    e.stopPropagation()
  }

  // Handle window bounds and dragging/resizing
  createEffect(
    () => isDragging() || isResizing(),
    (moving) => {
      const getBoundedPosition = (
        x: number,
        y: number,
        width: number,
        height: number
      ) => {
        const maxX = window.innerWidth - width
        const maxY = window.innerHeight - height
        return {
          x: Math.max(0, Math.min(x, maxX)),
          y: Math.max(0, Math.min(y, maxY)),
        }
      }

      const getBoundedSize = (width: number, height: number) => {
        const maxWidth = window.innerWidth - position().x
        const maxHeight = window.innerHeight - position().y
        return {
          width: Math.max(MIN_WIDTH, Math.min(width, maxWidth)),
          height: Math.max(MIN_HEIGHT, Math.min(height, maxHeight)),
        }
      }

      const handleEnd = () => {
        if (isDragging()) {
          const finalPosition = {
            x: position().x + localTransform().x,
            y: position().y + localTransform().y,
          }
          setPosition(finalPosition)
          setLocalTransform({ x: 0, y: 0 })
        }
        setIsDragging(false)
        setIsResizing(false)
        setResizeEdge(null)
      }

      const handleMove = (e: MouseEvent | TouchEvent) => {
        const clientX = "touches" in e ? e.touches[0].clientX : e.clientX
        const clientY = "touches" in e ? e.touches[0].clientY : e.clientY

        if (isDragging()) {
          const newX = clientX - dragOffset().x
          const newY = clientY - dragOffset().y
          const boundedPos = getBoundedPosition(
            newX,
            newY,
            size().width,
            size().height
          )
          setLocalTransform({
            x: boundedPos.x - position().x,
            y: boundedPos.y - position().y,
          })
        }

        if (isResizing() && resizeEdge()) {
          let newWidth = size().width
          let newHeight = size().height
          let newX = position().x
          let newY = position().y

          const dx = clientX - resizeStart().x
          const dy = clientY - resizeStart().y

          if (resizeEdge()!.includes("e")) newWidth = size().width + dx
          if (resizeEdge()!.includes("s")) newHeight = size().height + dy
          if (resizeEdge()!.includes("w")) {
            newWidth = size().width - dx
            newX = position().x + dx
          }
          if (resizeEdge()!.includes("n")) {
            newHeight = size().height - dy
            newY = position().y + dy
          }

          const boundedSize = getBoundedSize(newWidth, newHeight)
          setSize(boundedSize)

          if (resizeEdge()!.includes("w") || resizeEdge()!.includes("n")) {
            const boundedPos = getBoundedPosition(
              newX,
              newY,
              boundedSize.width,
              boundedSize.height
            )
            setPosition(boundedPos)
          }

          setResizeStart({ x: clientX, y: clientY })
        }
      }

      if (moving) {
        window.addEventListener("mousemove", handleMove)
        window.addEventListener("mouseup", handleEnd)
        window.addEventListener("touchmove", handleMove)
        window.addEventListener("touchend", handleEnd)

        return () => {
          window.removeEventListener("mousemove", handleMove)
          window.removeEventListener("mouseup", handleEnd)
          window.removeEventListener("touchmove", handleMove)
          window.removeEventListener("touchend", handleEnd)
        }
      }
    }
  )

  // A question such as "Discard changes?" hides this modal while it is asked.
  // Keep the control in use, so that the modal comes back to it.
  let lastFocused: HTMLElement | null = null

  createEffect(
    () => ({
      open: isOpen(),
      active: !usesTopDrawer || drawerSlot.isActive(),
      interactive: allowsBackgroundInteraction(),
    }),
    ({ open, active: drawerActive, interactive }) => {
      if (!open || !modalRef || !drawerActive) return
      // Track allowsBackgroundInteraction() reactively so the trap's lifecycle
      // stays correct: when the viewport crosses the dock breakpoint and the
      // modal flips between trapping and background-interactive, the trap is torn
      // down / recreated to match. Recreating used to steal focus from a field
      // the user is typing in (e.g. ArtifactsModal rename) on resize/fullscreen;
      // we now stop the steal at its source below instead of disabling tracking.
      if (interactive) return

      const activeModalRef = modalRef
      const activeTabsContainerRef = tabsContainerRef
      // If the user is mid-edit in an editable field inside this modal, point the
      // trap's initial focus at that element so its focus step is a no-op instead
      // of yanking the caret to the container/active tab.
      const active = document.activeElement
      const editableInModal =
        active instanceof HTMLElement &&
        activeModalRef.contains(active) &&
        (active.isContentEditable ||
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement)
          ? active
          : null
      const openedFrom = modalState?.openedFrom
      const startingControl = window.matchMedia("(pointer: coarse)").matches
        ? null
        : ((lastFocused?.isConnected ? lastFocused : null) ??
          initialFocus?.() ??
          null)
      const releaseFocusTrap = activateModalFocusTrap({
        // The drawer can still be sliding in from above the window.
        allowOffscreenInitialFocus: startingControl !== null,
        initialFocusTarget:
          editableInModal ??
          startingControl ??
          activeTabsContainerRef?.querySelector<HTMLElement>(
            "[data-state=active]"
          ) ??
          null,
        modalElement: activeModalRef,
        onClose: closeModal,
        returnFocusTo:
          returnFocusTo ??
          (openedFrom?.isConnected ? openedFrom : capturedOpener),
      })

      return releaseFocusTrap
    }
  )

  // Focus the active tab content container to capture key events
  createEffect(
    () => !usesTopDrawer || drawerSlot.isActive(),
    (activeDrawer) => {
      if (!modalState || !tabsContainerRef || !activeDrawer) return
      const activeTab = tabsContainerRef.querySelector(`[data-state=active]`)
      if (!(activeTab instanceof HTMLElement)) return
      // Don't steal focus from a field that's already focused inside this modal
      // (e.g. an autofocused input in the first tab's content, or a rename field
      // mid-edit). Only grab the tab container when focus isn't already on an
      // editable element within this modal.
      const active = document.activeElement
      const focusIsOnEditableInModal =
        active instanceof HTMLElement &&
        !!modalRef?.contains(active) &&
        (active.isContentEditable ||
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement)
      if (focusIsOnEditableInModal) return
      activeTab.focus()
    }
  )

  const handleTabChange = (tabId: string) => {
    triggerHaptic(HapticPattern.Light)
    setActiveTabId(tabId)
    // Persist to localStorage if persistTabKey is set
    if (persistTabKey) {
      try {
        localStorage.setItem(persistTabKey, tabId)
      } catch {
        // localStorage not available
      }
    }
    if (onTabChange) {
      onTabChange(tabId)
    }
  }

  const isTabLocked = (minimumTier?: number) => {
    if (!minimumTier) return false
    const userTier = queryData(userQuery)?.planTier || 0
    return userTier < minimumTier
  }

  if (!modalState) return null

  const modalStyle = () => {
    // Fixed centered mode - centered on screen with fixed size
    if (usesTopDrawer) {
      const modalSize = initialSize ?? { width: 600, height: 700 }
      return {
        "z-index": zIndex,
        display: drawerSlot.isActive() ? undefined : "none",
        position: "fixed" as const,
        width: `${modalSize.width}px`,
        height: `${modalSize.height}px`,
        "max-width": "var(--drawer-width, calc(100vw - 24px))",
        "max-height": "var(--drawer-available-height, calc(100dvh - 80px))",
      }
    }

    // Fullscreen mode
    if (isFullscreen()) {
      return {
        "z-index": zIndex,
        width: "100%",
        height: "100%",
        position: "fixed" as const,
        top: "0",
        left: "0",
        right: "0",
        bottom: "0",
        "padding-bottom": "env(safe-area-inset-bottom)",
        "padding-top": "env(safe-area-inset-top)",
        "padding-left": "env(safe-area-inset-left)",
        "padding-right": "env(safe-area-inset-right)",
      }
    }

    if (isDocked()) {
      const dockStyle = {
        "z-index": zIndex,
        position: "fixed" as const,
        left: "0",
        right: "0",
        width: "100%",
        height: mobileDockSize,
        "max-height":
          "calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
        "padding-bottom": "env(safe-area-inset-bottom)",
        "padding-top": "env(safe-area-inset-top)",
        "padding-left": "env(safe-area-inset-left)",
        "padding-right": "env(safe-area-inset-right)",
      }

      return mobileDock === "top"
        ? { ...dockStyle, top: "0" }
        : { ...dockStyle, bottom: "0" }
    }

    // Draggable/resizable mode
    return {
      "z-index": zIndex,
      position: "fixed" as const,
      left: `${position().x}px`,
      top: `${position().y}px`,
      width: `${size().width}px`,
      height: `${size().height}px`,
      transform: `translate(${localTransform().x}px, ${localTransform().y}px)`,
    }
  }

  return (
    <DrawerDialogContext
      value={{
        requestedOpen: () => !!modalState && usesTopDrawer,
        active: drawerSlot.isActive,
      }}
    >
      <Portal
        mount={
          usesTopDrawer
            ? getTopDrawerPortalRoot()
            : (document.getElementById("modal-root") ?? document.body)
        }
      >
        {/* Backdrop overlay for fixedCentered modals */}
        <Show when={usesTopDrawer && drawerSlot.isActive()}>
          <div
            class="top-drawer-backdrop fixed inset-0"
            style={{ "z-index": zIndex - 1 }}
            onClick={closeModal}
          />
        </Show>
        <div
          ref={(el) => {
            modalRef = el
          }}
          onFocusIn={(event) => {
            // Solid also forwards focus from portaled children. Keep the
            // parent control so it can regain focus when the child closes.
            if (
              event.target instanceof HTMLElement &&
              event.currentTarget.contains(event.target)
            ) {
              lastFocused = event.target
            }
          }}
          data-modal-root="true"
          data-modal-z-index={String(zIndex)}
          class={cn(
            "bg-background border shadow-lg flex flex-col rounded-lg overflow-hidden",
            !usesTopDrawer && isFullscreen() ? "fullscreen" : "",
            !usesTopDrawer &&
              isDocked() &&
              (mobileDock === "top"
                ? "rounded-t-none rounded-b-xl"
                : "rounded-b-none rounded-t-xl"),
            usesTopDrawer && "top-drawer-dialog"
          )}
          style={modalStyle()}
          role="dialog"
          aria-modal={allowsBackgroundInteraction() ? "false" : "true"}
          aria-labelledby={titleId}
          tabindex={-1}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeModal()
            } else {
              bringToFront()
            }
          }}
          onTouchStart={(e) => {
            const target = e.target as HTMLElement
            const isInteractive =
              target.tagName === "BUTTON" ||
              target.tagName === "A" ||
              target.tagName === "INPUT" ||
              target.closest("button") ||
              target.closest("a") ||
              target.closest("input")

            if (!isInteractive) {
              bringToFront()
            }
          }}
        >
          {/* Modal Header */}
          <Show
            when={headerOverride?.(titleId, closeModal)}
            fallback={
              <div
                class="border-b flex items-center justify-between py-4 px-4 select-none"
                onMouseDown={handleStartDrag}
                onTouchStart={handleStartDrag}
              >
                <div class="flex items-center gap-3 min-w-0 overflow-hidden">
                  {headerLeftContent}
                  <Show when={icon}>
                    <span class="shrink-0">{icon}</span>
                  </Show>
                  <h2
                    id={titleId}
                    class={cn(
                      "text-lg font-medium truncate",
                      useGradientTitle && "gradient-title font-semibold"
                    )}
                  >
                    {title}
                  </h2>
                  {headerAfterTitleContent}
                </div>

                <div class="flex items-center gap-2" data-modal-control>
                  {headerRightContent}
                  <Show when={!notResizable && !usesTopDrawer}>
                    <button
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setFullscreenTouched(true)
                        setIsFullscreen((prev) => !prev)
                      }}
                      class="text-muted-foreground hover:text-foreground p-2 rounded-md hover:bg-muted transition-colors max-sm:min-h-11 max-sm:min-w-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                      aria-label={
                        isFullscreen()
                          ? t(msg("Exit fullscreen"))
                          : t(msg("Enter fullscreen"))
                      }
                    >
                      <Show
                        when={isFullscreen()}
                        fallback={<Maximize2 size={18} />}
                      >
                        <Minimize2 size={18} />
                      </Show>
                    </button>
                  </Show>
                  <button
                    onClick={closeModal}
                    class="text-muted-foreground hover:text-foreground p-2 rounded-md hover:bg-muted transition-colors max-sm:min-h-11 max-sm:min-w-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    aria-label={t(msg("Close"))}
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>
            }
          >
            {(header) => header()}
          </Show>

          {/* Modal Content with Tabs */}
          <Show
            when={tabs && tabs.length > 0}
            fallback={
              <div class="flex-1 overflow-auto p-0 min-h-0">{children}</div>
            }
          >
            <Tabs
              value={activeTabId()}
              onChange={handleTabChange}
              class={cn(
                "flex flex-1 overflow-hidden",
                sidebarTabs ? "flex-row" : "flex-col"
              )}
            >
              <div
                class={cn(
                  "scrollbar-thin",
                  sidebarTabs
                    ? "w-56 shrink-0 overflow-y-auto border-r bg-muted/20 p-2"
                    : "overflow-x-auto overflow-y-hidden"
                )}
                style={{ "touch-action": sidebarTabs ? "pan-y" : "pan-x" }}
              >
                <TabsList
                  class={cn(
                    sidebarTabs
                      ? "h-auto w-full flex-col items-stretch justify-start gap-1 bg-transparent p-0"
                      : "h-12 w-max min-w-full bg-transparent justify-start px-2 rounded-none border-b border-border flex-nowrap"
                  )}
                  ref={(el) => {
                    tabsContainerRef = el
                  }}
                >
                  <For each={tabs}>
                    {(tab) => {
                      const locked = isTabLocked(tab.minimumTier)
                      // Determine upgrade tier name
                      const tier = tab.minimumTier || 0
                      const tierName = planTierDisplayName(tier)
                      return (
                        <TabsTrigger
                          value={tab.id}
                          data-tab-id={tab.id}
                          class={cn(
                            "modal-tab hover:bg-muted/50 data-selected:bg-muted data-selected:shadow-none transition-colors",
                            sidebarTabs
                              ? "h-10 w-full justify-start rounded-md px-3 data-selected:ring-1 data-selected:ring-border/70"
                              : "h-full rounded-t-md rounded-b-none px-4 data-selected:border-b-2 data-selected:border-primary",
                            tab.customClass === "danger" && "text-destructive",
                            locked && "premium-tab relative"
                          )}
                        >
                          <div class="flex items-center gap-2">
                            <Show when={tab.icon}>
                              <span class="shrink-0">{tab.icon}</span>
                            </Show>
                            <span>{tab.label}</span>
                            <Show when={locked}>
                              <div class="flex items-center gap-1 bg-primary text-primary-foreground rounded px-1.5 py-0.5 text-xs font-medium ml-1">
                                <Crown class="h-3 w-3" />
                                <span>{tierName}</span>
                              </div>
                            </Show>
                          </div>
                        </TabsTrigger>
                      )
                    }}
                  </For>
                </TabsList>
              </div>

              <For each={tabs}>
                {(tab) => {
                  const locked = isTabLocked(tab.minimumTier)
                  // Determine upgrade tier name for overlay button
                  const tier = tab.minimumTier || 0
                  const tierName = planTierDisplayName(tier)
                  return (
                    <TabsContent
                      value={tab.id}
                      class="flex-1 h-full overflow-auto p-0 focus-visible:outline-none data-[state=active]:flex flex-col relative"
                    >
                      <Show when={locked} fallback={tab.content}>
                        <div class="h-full w-full flex flex-col">
                          {/* Dimmed content underneath */}
                          <div class="flex-1 opacity-30 pointer-events-none overflow-hidden">
                            {tab.content}
                          </div>
                          {/* Overlay with upgrade prompt */}
                          <div class="absolute inset-0 flex items-center justify-center z-10 bg-background/60">
                            <div class="text-center p-8 space-y-4 max-w-lg">
                              <Crown class="h-12 w-12 mx-auto text-primary" />
                              <h3 class="text-2xl font-bold">
                                <T>Premium Feature</T>
                              </h3>
                              {/* Custom sales pitch if provided */}
                              <Show
                                when={tab.salesPitch}
                                fallback={
                                  <p class="text-muted-foreground">
                                    <T>
                                      Unlock <Var>{tab.label}</Var> and other
                                      premium features by upgrading your plan.
                                    </T>
                                  </p>
                                }
                              >
                                <div class="text-lg text-muted-foreground">
                                  {tab.salesPitch}
                                </div>
                              </Show>
                              <Button
                                variant="default"
                                class="mt-4"
                                onClick={() =>
                                  createOpenHandler(id, "general")()
                                }
                              >
                                <T>
                                  Upgrade to <Var>{tierName}</Var>
                                </T>
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Show>
                    </TabsContent>
                  )
                }}
              </For>
            </Tabs>
          </Show>

          {/* Resize Handles - only shown when floating, not fullscreen, not notResizable, and not fixedCentered */}
          <Show
            when={
              !isFullscreen() && !isDocked() && !notResizable && !usesTopDrawer
            }
          >
            <div
              class="absolute top-0 left-1/2 -translate-x-1/2 w-full h-1 cursor-n-resize"
              onMouseDown={(e) => handleStartResize(e, "n")}
              onTouchStart={(e) => handleStartResize(e, "n")}
            />
            <div
              class="absolute right-0 top-1/2 -translate-y-1/2 w-1 h-full cursor-e-resize"
              onMouseDown={(e) => handleStartResize(e, "e")}
              onTouchStart={(e) => handleStartResize(e, "e")}
            />
            <div
              class="absolute bottom-0 left-1/2 -translate-x-1/2 w-full h-1 cursor-s-resize"
              onMouseDown={(e) => handleStartResize(e, "s")}
              onTouchStart={(e) => handleStartResize(e, "s")}
            />
            <div
              class="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-full cursor-w-resize"
              onMouseDown={(e) => handleStartResize(e, "w")}
              onTouchStart={(e) => handleStartResize(e, "w")}
            />

            {/* Corner resize handles */}
            <div
              class="absolute top-0 left-0 w-4 h-4 cursor-nw-resize"
              onMouseDown={(e) => handleStartResize(e, "nw")}
              onTouchStart={(e) => handleStartResize(e, "nw")}
            />
            <div
              class="absolute top-0 right-0 w-4 h-4 cursor-ne-resize"
              onMouseDown={(e) => handleStartResize(e, "ne")}
              onTouchStart={(e) => handleStartResize(e, "ne")}
            />
            <div
              class="absolute bottom-0 right-0 w-4 h-4 cursor-se-resize"
              onMouseDown={(e) => handleStartResize(e, "se")}
              onTouchStart={(e) => handleStartResize(e, "se")}
            />
            <div
              class="absolute bottom-0 left-0 w-4 h-4 cursor-sw-resize"
              onMouseDown={(e) => handleStartResize(e, "sw")}
              onTouchStart={(e) => handleStartResize(e, "sw")}
            />
          </Show>
        </div>
      </Portal>
    </DrawerDialogContext>
  )
}
