import {
  Briefcase,
  ChevronRight,
  GripVertical,
  Maximize2,
  Minimize2,
  Terminal,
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
import { AgentJobsList } from "@/components/agent-tasks/AgentJobsList"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { MenuPanelContent } from "@/components/threads/MenuPanelContent"
import { useTheme } from "@/components/theme-provider"
import Spinner from "@/components/ui/Spinner"
import {
  requestArtifactViewer,
  requestArtifactWorkspaceMode,
  rightPaneTab,
  rightSidebarFullscreen,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import {
  markAllFileNotificationsRead,
  useNotifications,
} from "@/hooks/useNotifications"
import { mainSurface } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"

import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { shouldAutoOpenAgentTasks } from "@/lib/agentTaskAutoOpen"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import "./WidescreenLayout.css"

interface DesktopLayoutProps {
  topBar?: JSX.Element
  chatFeed: JSX.Element
  leftSidebar?: JSX.Element
  variant?: "legacy" | "v2"
}

/**
 * Desktop/widescreen layout with memory network sidebar attached to chat.
 * Only rendered on screens >= 1280px width.
 */
export default function DesktopLayout(props: DesktopLayoutProps) {
  const t = useT()
  const { effectiveTheme } = useTheme()
  const modal = useModal()

  // Right sidebar state
  const [sidebarWidth, setSidebarWidth] = createSignal(760)
  const [isResizing, setIsResizing] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let sidebarRef!: HTMLElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let resizeHandleRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let chatContentRef!: HTMLElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let agentTasksContainerRef: HTMLDivElement | undefined

  const [frozenChatWidth, setFrozenChatWidth] = createSignal<number | null>(
    null
  )

  const { leftSidebarCompact, setLeftSidebarCompact } = useSettingsSidebar()
  const { count: runningJobCount } = useRunningJobCount()
  const { fileNotificationsUnreadCount } = useNotifications()
  const showRightSidebar = () =>
    mainSurface() !== "settings" && rightSidebarOpen()
  const showRightSidebarFullscreen = () =>
    showRightSidebar() && rightSidebarFullscreen()

  // Reveal the Agent Tasks surface: switch the files center-pane tab if it's
  // open there, otherwise point the right pane at agent-tasks and open it
  // (preserving the chat scroll position). Used by the running-jobs auto-open
  // when a job transitions 0 → running.
  const openAgentTasksPanel = () => {
    const filesInCenter = document.querySelector('[data-main-surface="files"]')
    if (filesInCenter) {
      window.dispatchEvent(
        new CustomEvent("ditto:set-files-tab", {
          detail: { tab: "agent-tasks" },
        })
      )
      return
    }
    // Opening the sidebar starts a 300ms CSS width transition and the tab
    // switch swaps <Show> subtrees — both reflow the chat continuously, so a
    // one-shot RAF restore isn't enough: the frame-guard in
    // withScrollPreservationSync is what keeps the chat from jumping to top
    // (this fires from a background poll, e.g. a job approved on another
    // device, so the user is often mid-read when it triggers).
    withScrollPreservationSync(() => {
      setRightPaneTab("agent-tasks")
      if (!rightSidebarOpen()) {
        setRightSidebarOpen(true)
      }
    })
  }

  // Auto-open agent tasks only when count transitions from 0 → positive.
  // Avoids re-triggering on every poll cycle while jobs are already running.
  let prevRunningCount = 0
  createEffect(() => {
    const count = runningJobCount()
    if (mainSurface() === "settings") {
      prevRunningCount = count
      return
    }
    if (shouldAutoOpenAgentTasks(prevRunningCount, count)) {
      openAgentTasksPanel()
    }
    prevRunningCount = count
  })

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
        withScrollPreservationSync(() => {
          modal.createCloseHandler(ModalId.artifacts)()
          setRightSidebarFullscreen(false)
          setFrozenChatWidth(null)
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
      setFrozenChatWidth(null)
    }
  })

  const toggleCollapse = () => {
    withScrollPreservationSync(() => {
      setRightSidebarFullscreen(false)
      setFrozenChatWidth(null)
      setRightSidebarOpen((prev) => !prev)
    })
  }

  const toggleFullscreen = (): void => {
    triggerHaptic(HapticPattern.Light)
    withScrollPreservationSync(() => {
      setRightSidebarFullscreen((isFullscreen) => {
        const next = !isFullscreen
        if (next) {
          const width = chatContentRef?.getBoundingClientRect().width
          setFrozenChatWidth(width > 0 ? width : null)
        } else {
          setFrozenChatWidth(null)
        }
        return next
      })
    })
  }

  const closeSidebar = (): void => {
    triggerHaptic(HapticPattern.Light)
    track("artifacts", {
      action: "close",
      entry: "widescreen_sidebar",
    })
    withScrollPreservationSync(() => {
      setRightSidebarFullscreen(false)
      setFrozenChatWidth(null)
      setRightSidebarOpen(false)
    })
  }

  return (
    <div
      class={cn(
        "widescreen-layout fixed inset-0 flex h-svh overflow-hidden",
        props.variant === "v2" && "bg-background"
      )}
      data-app-shell={props.variant === "v2" ? "v2" : "legacy"}
    >
      {/* Skip to main content link for keyboard navigation */}
      <a
        href="#main-content"
        class="absolute left-0 top-0 z-[9999] -translate-y-full bg-primary text-primary-foreground px-4 py-2 rounded-md focus:translate-y-0 focus:m-2 transition-transform"
      >
        <T>Skip to main content</T>
      </a>

      {/* Background gradient belongs only to the legacy presentation. */}
      <Show when={props.variant !== "v2"}>
        <div class="widescreen-background absolute inset-0" />
      </Show>

      {/* Main content area */}
      <div class="widescreen-main flex-1 min-w-0">
        <div class="widescreen-chat-container">
          <aside
            class={cn(
              "widescreen-left-sidebar",
              !props.leftSidebar &&
                leftSidebarCompact() &&
                "widescreen-left-sidebar-compact"
            )}
            aria-label={t(msg("Ditto navigation"))}
          >
            <Suspense fallback={<LeftSidebarFallback />}>
              {props.leftSidebar ?? (
                <MenuPanelContent
                  onClose={() => undefined}
                  persistent
                  compact={leftSidebarCompact()}
                  onToggleCompact={() =>
                    setLeftSidebarCompact((value) => !value)
                  }
                />
              )}
            </Suspense>
          </aside>

          <div
            class={cn(
              "widescreen-center",
              showRightSidebarFullscreen() && "widescreen-center-fullscreen"
            )}
          >
            <main
              ref={chatContentRef}
              id="main-content"
              class={cn(
                "widescreen-chat-content",
                showRightSidebarFullscreen() &&
                  "widescreen-chat-content-fullscreen-hidden"
              )}
              style={
                showRightSidebarFullscreen() && frozenChatWidth() !== null
                  ? {
                      width: `${frozenChatWidth()}px`,
                      flex: "0 0 auto",
                    }
                  : undefined
              }
              aria-hidden={showRightSidebarFullscreen()}
              inert={showRightSidebarFullscreen()}
            >
              {props.topBar}
              {props.chatFeed}
            </main>

            {/* Right Resize Handle */}
            <Show when={showRightSidebar() && !rightSidebarFullscreen()}>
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
                  aria-label={t(msg("Collapse sidebar"))}
                >
                  <ChevronRight class="h-4 w-4" />
                </button>
              </div>
            </Show>

            {/* Right Sidebar */}
            <aside
              ref={sidebarRef}
              aria-label={t(msg("Files"))}
              class={cn(
                "widescreen-sidebar",
                !showRightSidebar() && "widescreen-sidebar-collapsed",
                isResizing() && "no-transition",
                showRightSidebarFullscreen() && "widescreen-sidebar-fullscreen"
              )}
              style={{
                width: showRightSidebarFullscreen()
                  ? undefined
                  : !showRightSidebar()
                    ? "0px"
                    : `${sidebarWidth()}px`,
                "min-width": showRightSidebarFullscreen()
                  ? undefined
                  : !showRightSidebar()
                    ? "0px"
                    : `${sidebarWidth()}px`,
              }}
            >
              <div
                class="widescreen-sidebar-content"
                data-theme={effectiveTheme()}
              >
                <Show when={showRightSidebar()}>
                  <div class="widescreen-sidebar-view-header">
                    <div class="flex min-w-0 flex-1 items-center gap-1">
                      {/* Tabs */}
                      <button
                        type="button"
                        class={cn(
                          "relative flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-semibold transition-colors",
                          rightPaneTab() === "files"
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                        onClick={() => {
                          withScrollPreservationSync(() =>
                            setRightPaneTab("files")
                          )
                          // Opening Files clears the unread file-share badge.
                          if (fileNotificationsUnreadCount() > 0) {
                            void markAllFileNotificationsRead()
                          }
                        }}
                      >
                        <Briefcase class="h-3.5 w-3.5" />
                        <T>Files</T>
                        <Show when={fileNotificationsUnreadCount() > 0}>
                          <span class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                            {fileNotificationsUnreadCount()}
                          </span>
                        </Show>
                      </button>
                      <button
                        type="button"
                        aria-label={
                          runningJobCount() > 0
                            ? `Agent Tasks, ${runningJobCount()} running`
                            : "Agent Tasks"
                        }
                        class={cn(
                          "relative flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-semibold transition-colors",
                          rightPaneTab() === "agent-tasks"
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                        onClick={() => {
                          withScrollPreservationSync(() => {
                            setRightPaneTab("agent-tasks")
                          })
                          requestAnimationFrame(() => {
                            agentTasksContainerRef?.scrollTo({
                              top: 0,
                              behavior: "smooth",
                            })
                          })
                        }}
                      >
                        <Terminal class="h-3.5 w-3.5" />
                        <T>Tasks</T>
                        <Show when={runningJobCount() > 0}>
                          <span class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                            {runningJobCount()}
                          </span>
                        </Show>
                      </button>
                    </div>
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        onClick={toggleFullscreen}
                        aria-label={
                          rightSidebarFullscreen()
                            ? t(msg("Exit fullscreen"))
                            : t(msg("Fullscreen"))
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
                        aria-label={t(msg("Close sidebar"))}
                      >
                        <ChevronRight class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </Show>

                <Show when={showRightSidebar()}>
                  <Show when={rightPaneTab() === "files"}>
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
                  <Show when={rightPaneTab() === "agent-tasks"}>
                    <div
                      ref={agentTasksContainerRef}
                      class="min-h-0 flex-1 overflow-y-auto bg-background"
                    >
                      <SidebarErrorBoundary context="agent-tasks">
                        <Suspense
                          fallback={
                            <div class="widescreen-sidebar-loading">
                              <Spinner size="lg" />
                            </div>
                          }
                        >
                          <AgentJobsList />
                        </Suspense>
                      </SidebarErrorBoundary>
                    </div>
                  </Show>
                </Show>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </div>
  )
}

function LeftSidebarFallback() {
  const t = useT()
  return (
    <div
      class="widescreen-left-sidebar-content p-3"
      aria-label={t(msg("Loading navigation"))}
    >
      <div class="flex h-full flex-col gap-3">
        <div class="h-8 w-8 rounded-md bg-muted/70" />
        <div class="space-y-2">
          <div class="h-9 rounded-md bg-muted/60" />
          <div class="h-9 rounded-md bg-muted/45" />
          <div class="h-9 rounded-md bg-muted/45" />
        </div>
        <div class="mt-auto space-y-2">
          <div class="h-8 rounded-md bg-muted/35" />
          <div class="h-8 rounded-md bg-muted/35" />
        </div>
      </div>
    </div>
  )
}
