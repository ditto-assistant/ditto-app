import {
  Briefcase,
  ChevronRight,
  GripVertical,
  Maximize2,
  Minimize2,
} from "lucide-solid"
import {
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  Show,
  Suspense,
  untrack,
} from "solid-js"
import { ArtifactsWorkspace } from "@/components/ArtifactsModal"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { MenuPanelContent } from "@/components/threads/MenuPanelContent"
import { useTheme } from "@/components/theme-provider"
import Spinner from "@/components/ui/Spinner"
import {
  requestArtifactViewer,
  requestArtifactWorkspaceMode,
  rightSidebarFullscreen,
  rightSidebarOpen,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import "./WidescreenLayout.css"

interface DesktopLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
}

/**
 * Desktop/widescreen layout with memory network sidebar attached to chat.
 * Only rendered on screens >= 1280px width.
 */
export default function DesktopLayout(props: DesktopLayoutProps) {
  const { effectiveTheme } = useTheme()
  const modal = useModal()
  const { activeThreadId, sessions } = useThreads()

  // Right sidebar state
  const [sidebarWidth, setSidebarWidth] = createSignal(760)
  const [isResizing, setIsResizing] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let sidebarRef!: HTMLElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let resizeHandleRef!: HTMLDivElement

  const prefersReducedMotion = useReducedMotion()
  const [filesFullscreenLayout, setFilesFullscreenLayout] = createSignal(false)
  const [chatWipeAway, setChatWipeAway] = createSignal(false)
  let exitFullscreenTimer: ReturnType<typeof setTimeout> | undefined

  const FILES_FULLSCREEN_WIPE_MS = 340

  const { leftSidebarCompact, setLeftSidebarCompact } = useSettingsSidebar()
  const activeFilesAgentName = () => {
    const activeId = activeThreadId()
    if (!activeId) return "Main Agent"
    return (
      sessions().find((session) => session.id === activeId)?.title || "Agent"
    )
  }

  // Widescreen keeps artifact inspection attached to the chat instead of
  // opening a fullscreen modal.
  createEffect(() => {
    const modalState = modal.getModalState(ModalId.artifacts)

    if (modalState) {
      untrack(() => {
        const initialTarget = modalState.initialTabId ?? ""
        if (initialTarget === "library" || initialTarget === "bookmarks") {
          requestArtifactWorkspaceMode("bookmarks")
        } else if (initialTarget.startsWith("artifact:")) {
          requestArtifactViewer(initialTarget.slice("artifact:".length))
        } else {
          requestArtifactWorkspaceMode("artifacts")
        }
        withScrollPreservation(() => {
          modal.createCloseHandler(ModalId.artifacts)()
          setRightSidebarFullscreen(false)
          setFilesFullscreenLayout(false)
          setChatWipeAway(false)
          setRightSidebarOpen(true)
        })
      })
    }
  })

  // Right sidebar resize handlers
  const handleResizeStart = (e: MouseEvent) => {
    e.preventDefault()
    setIsResizing(true)
  }

  const handleResize = (e: MouseEvent) => {
    if (!isResizing() || !sidebarRef) return
    const container = sidebarRef.closest(".widescreen-chat-container")
    if (!container) return
    const containerRect = container.getBoundingClientRect()
    const newWidth = containerRect.right - e.clientX
    const minWidth = 420
    const maxWidth = Math.min(1280, containerRect.width * 0.8)
    const clampedWidth = Math.max(minWidth, Math.min(maxWidth, newWidth))
    setSidebarWidth(clampedWidth)
  }

  const cleanupResize = () => {
    document.removeEventListener("mousemove", handleResize)
    document.removeEventListener("mouseup", handleResizeEnd)
    document.body.style.cursor = ""
    document.body.style.userSelect = ""
  }

  const handleResizeEnd = () => {
    cleanupResize()
    setIsResizing(false)
  }

  createEffect(() => {
    if (isResizing()) {
      document.addEventListener("mousemove", handleResize)
      document.addEventListener("mouseup", handleResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      onCleanup(cleanupResize)
    }
  })

  onCleanup(cleanupResize)

  // Reset fullscreen when sidebar closes
  createEffect(() => {
    if (!rightSidebarOpen()) {
      setRightSidebarFullscreen(false)
      setFilesFullscreenLayout(false)
      setChatWipeAway(false)
      if (exitFullscreenTimer) {
        clearTimeout(exitFullscreenTimer)
        exitFullscreenTimer = undefined
      }
    }
  })

  onCleanup(() => {
    if (exitFullscreenTimer) clearTimeout(exitFullscreenTimer)
  })

  const toggleCollapse = () => {
    withScrollPreservation(() => {
      setRightSidebarFullscreen(false)
      setFilesFullscreenLayout(false)
      setChatWipeAway(false)
      setRightSidebarOpen((prev) => !prev)
    })
  }

  const enterFilesFullscreen = () => {
    setRightSidebarFullscreen(true)
    setFilesFullscreenLayout(true)
    setChatWipeAway(false)

    if (prefersReducedMotion() === true) {
      setChatWipeAway(true)
      return
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => setChatWipeAway(true))
    })
  }

  const exitFilesFullscreen = () => {
    setChatWipeAway(false)

    if (prefersReducedMotion() === true) {
      setRightSidebarFullscreen(false)
      setFilesFullscreenLayout(false)
      return
    }

    if (exitFullscreenTimer) clearTimeout(exitFullscreenTimer)
    exitFullscreenTimer = setTimeout(() => {
      exitFullscreenTimer = undefined
      setRightSidebarFullscreen(false)
      setFilesFullscreenLayout(false)
    }, FILES_FULLSCREEN_WIPE_MS)
  }

  const toggleFullscreen = () => {
    triggerHaptic(HapticPattern.Light)
    withScrollPreservation(() => {
      if (rightSidebarFullscreen()) {
        exitFilesFullscreen()
      } else {
        enterFilesFullscreen()
      }
    })
  }

  const closeSidebar = () => {
    triggerHaptic(HapticPattern.Light)
    track("artifacts", {
      action: "close",
      entry: "widescreen_sidebar",
    })
    withScrollPreservation(() => {
      setRightSidebarFullscreen(false)
      setFilesFullscreenLayout(false)
      setChatWipeAway(false)
      setRightSidebarOpen(false)
    })
  }

  return (
    <div class="widescreen-layout fixed inset-0 flex h-svh overflow-hidden">
      {/* Skip to main content link for keyboard navigation */}
      <a
        href="#main-content"
        class="absolute left-0 top-0 z-[9999] -translate-y-full bg-primary text-primary-foreground px-4 py-2 rounded-md focus:translate-y-0 focus:m-2 transition-transform"
      >
        Skip to main content
      </a>

      {/* Background gradient */}
      <div class="widescreen-background absolute inset-0" />

      {/* Main content area */}
      <div class="widescreen-main flex-1 min-w-0">
        <div class="widescreen-chat-container">
          <aside
            class={cn(
              "widescreen-left-sidebar",
              leftSidebarCompact() && "widescreen-left-sidebar-compact"
            )}
            aria-label="Ditto navigation"
          >
            <MenuPanelContent
              onClose={() => undefined}
              persistent
              compact={leftSidebarCompact()}
              onToggleCompact={() => setLeftSidebarCompact((value) => !value)}
            />
          </aside>

          <div
            class={cn(
              "widescreen-center",
              filesFullscreenLayout() && "widescreen-center-fullscreen"
            )}
          >
            <main
              id="main-content"
              class={cn(
                "widescreen-chat-content",
                filesFullscreenLayout() && "widescreen-chat-content-fullscreen",
                filesFullscreenLayout() &&
                  chatWipeAway() &&
                  "widescreen-chat-content-wipe-away"
              )}
            >
              {props.topBar}
              {props.chatFeed}
            </main>

            {/* Right Resize Handle */}
            <Show when={rightSidebarOpen() && !filesFullscreenLayout()}>
              <div
                ref={resizeHandleRef}
                class={cn(
                  "widescreen-resize-handle",
                  isResizing() && "widescreen-resize-handle-active"
                )}
                onMouseDown={handleResizeStart}
                style={{ cursor: "col-resize" }}
              >
                <div class="widescreen-resize-handle-grip">
                  <GripVertical class="h-4 w-4" />
                </div>
                <button
                  class="widescreen-resize-handle-collapse"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic(HapticPattern.Light)
                    toggleCollapse()
                  }}
                  aria-label="Collapse sidebar"
                >
                  <ChevronRight class="h-4 w-4" />
                </button>
              </div>
            </Show>

            {/* Right Sidebar */}
            <aside
              ref={sidebarRef}
              aria-label="Files"
              class={cn(
                "widescreen-sidebar",
                !rightSidebarOpen() && "widescreen-sidebar-collapsed",
                isResizing() && "no-transition",
                filesFullscreenLayout() && "widescreen-sidebar-fullscreen"
              )}
              style={{
                width: filesFullscreenLayout()
                  ? undefined
                  : !rightSidebarOpen()
                    ? "0px"
                    : `${sidebarWidth()}px`,
                "min-width": filesFullscreenLayout()
                  ? undefined
                  : !rightSidebarOpen()
                    ? "0px"
                    : `${sidebarWidth()}px`,
              }}
            >
              <div
                class="widescreen-sidebar-content"
                data-theme={effectiveTheme()}
              >
                <Show when={rightSidebarOpen()}>
                  <div class="widescreen-sidebar-view-header">
                    <div class="flex min-w-0 flex-1 items-center gap-2.5">
                      <Briefcase class="h-4 w-4 text-primary" />
                      <div class="flex min-w-0 flex-1 items-center gap-2">
                        <span class="shrink-0 text-sm font-semibold">
                          Files
                        </span>
                        <span class="inline-flex h-7 min-w-0 max-w-[14rem] items-center rounded-md border border-border bg-muted/20 px-2 font-serif text-xs font-bold text-foreground">
                          <span class="min-w-0 truncate">
                            {activeFilesAgentName()}
                          </span>
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        onClick={toggleFullscreen}
                        aria-label={
                          rightSidebarFullscreen()
                            ? "Exit fullscreen"
                            : "Fullscreen"
                        }
                      >
                        <Show
                          when={rightSidebarFullscreen()}
                          fallback={<Maximize2 class="h-4 w-4" />}
                        >
                          <Minimize2 class="h-4 w-4" />
                        </Show>
                      </button>
                      <button
                        type="button"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        onClick={closeSidebar}
                        aria-label="Close files sidebar"
                      >
                        <ChevronRight class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </Show>

                <Show when={rightSidebarOpen()}>
                  <SidebarErrorBoundary context="artifacts">
                    <Suspense
                      fallback={
                        <div class="widescreen-sidebar-loading">
                          <Spinner size="lg" />
                        </div>
                      }
                    >
                      <ArtifactsWorkspace context="sidebar" />
                    </Suspense>
                  </SidebarErrorBoundary>
                </Show>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </div>
  )
}
