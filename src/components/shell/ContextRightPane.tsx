import {
  createEffect,
  createSignal,
  lazy,
  Loading,
  onCleanup,
  Show,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { ConversationMemories } from "./ConversationContext"
import { AppWindow, Maximize2, Minimize2, X } from "lucide-solid"
import { FilesRightPaneContent } from "@/components/files/FilesRightPane"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import {
  rightPaneTab,
  rightSidebarDirectPreview,
  rightSidebarFullscreen,
  setRightPaneTab,
  setRightSidebarDirectPreview,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { requestFiles } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { showChat } from "@/components/files/cardSurfaceState"
import { requestFilePreview } from "@/lib/filePreview"
import { isFocusDropped } from "@/lib/restoreFocusIfDropped"
import { msg, T, useT } from "@/i18n"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { closeContextPane } from "./contextPaneNavigation"
import { useActiveChatContact } from "./useActiveChatContact"
import ChatSearchMedia from "./ChatSearchMedia"
import ChatMemorySavingToggle from "./ChatMemorySavingToggle"
import CloudComputerRow from "./CloudComputerRow"
import ThreadSubagents from "./ThreadSubagents"
import {
  canPopOutThread,
  isThreadWindow,
  openThreadWindow,
} from "@/desktop/threadWindow"
import { SharedAgentAccountNotice } from "@/components/agents/OwnerAccountNotice"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { toast } from "@/lib/toast"
import { useThreads } from "@/hooks/useThreads"
import type { ChatAgent } from "@/api/chatAgents"
import { agentAccent } from "./AgentAvatar"
import "./ConversationContext.css"

const AgentMemoryView = lazy(
  () => import("@/components/memories/agentMemory/AgentMemoryView")
)
const ChatContactsSidebar = lazy(() => import("./ChatContactsSidebar"))

export default function ContextRightPane(
  props: {
    narrow?: boolean
    headerDrawer?: boolean
    /** Phones: already the whole screen, so there is nothing to expand. */
    fullScreen?: boolean
  } = {}
) {
  const directory = useFilesDirectory()
  // Only a file opened from Chat details. The Library keeps its own selection.
  const chatPreview = () => {
    const target = directory.previewTarget()
    return target?.inChatDetails ? target : null
  }
  const t = useT()
  const contact = useActiveChatContact()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  // The agent whose memory covers the overview, while its chat is open.
  const [memoryTarget, setMemoryTarget] = createSignal<{
    agent: ChatAgent
    displayName: () => string
    contactId?: string
  }>()
  const memoryAgent = () => {
    const target = memoryTarget()
    return target && !chatPreview() && target.contactId === contact()?.id
      ? target.agent
      : undefined
  }
  const closeMemory = (): void => {
    setMemoryTarget(undefined)
    queueMicrotask(() => restoreOverviewFocus(6))
  }
  const directPreview = () => !!chatPreview() && rightSidebarDirectPreview()
  let paneRef: HTMLElement | undefined
  let closeRef: HTMLButtonElement | undefined
  let overviewRef: HTMLElement | undefined
  let overviewFocus: HTMLElement | undefined
  let overviewScrollTop = 0
  let restoreOverviewFrame = 0
  const cancelOverviewFocusRestore = () => {
    if (restoreOverviewFrame) cancelAnimationFrame(restoreOverviewFrame)
    restoreOverviewFrame = 0
  }
  const returnFocus =
    typeof document === "undefined" ? null : document.activeElement
  createEffect(
    () => props.narrow && !props.headerDrawer,
    (focus) => {
      if (focus) queueMicrotask(() => closeRef?.focus({ preventScroll: true }))
    }
  )
  createEffect(
    () => chatPreview()?.artifactId,
    (artifactId) => {
      if (!artifactId) {
        setRightSidebarFullscreen(false)
        return
      }
      cancelOverviewFocusRestore()
      // Hiding/inerting the overview row (e.g. after pressing Enter on a Media
      // or Files item) drops focus to document.body, and <Loading> can keep
      // .file-preview hidden until readQuery resolves. Watch until it is
      // visible so keyboard focus lands inside the opened preview reliably.
      let disposed = false
      let frame = 0
      let observer: MutationObserver | undefined
      const cleanup = () => {
        disposed = true
        if (frame) cancelAnimationFrame(frame)
        frame = 0
        observer?.disconnect()
        observer = undefined
      }
      const moveFocusIntoPreview = (): boolean => {
        if (disposed || !paneRef?.isConnected || !chatPreview()) return true
        const previewRoot = paneRef.querySelector<HTMLElement>(".file-preview")
        const active = document.activeElement
        if (
          active instanceof Node &&
          active !== document.body &&
          active !== document.documentElement &&
          !overviewRef?.contains(active)
        ) {
          return true
        }
        if (
          previewRoot &&
          previewRoot.getClientRects().length > 0 &&
          !previewRoot.closest("[hidden], [inert]")
        ) {
          previewRoot.focus({ preventScroll: true })
          return document.activeElement === previewRoot
        }
        return false
      }
      const attempt = () => {
        if (moveFocusIntoPreview()) cleanup()
      }
      queueMicrotask(attempt)
      if (typeof requestAnimationFrame === "function") {
        frame = requestAnimationFrame(() => {
          frame = 0
          attempt()
        })
      }
      if (paneRef && typeof MutationObserver === "function") {
        observer = new MutationObserver(attempt)
        observer.observe(paneRef, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden", "style", "class", "inert"],
        })
      }
      const timer = window.setTimeout(() => {
        if (!disposed && paneRef?.isConnected && chatPreview()) {
          if (isFocusDropped()) {
            const previewRoot =
              paneRef.querySelector<HTMLElement>(".file-preview")
            const fallback =
              (previewRoot?.isConnected ? previewRoot : undefined) ??
              (closeRef?.isConnected ? closeRef : undefined) ??
              paneRef.closest<HTMLElement>("[tabindex]")
            fallback?.focus({ preventScroll: true })
          }
        }
        cleanup()
      }, 1000)
      return () => {
        window.clearTimeout(timer)
        cleanup()
      }
    }
  )
  onCleanup(() => {
    cancelOverviewFocusRestore()
    setRightSidebarFullscreen(false)
    if (
      !props.headerDrawer &&
      paneRef?.contains(document.activeElement) &&
      returnFocus instanceof HTMLElement &&
      returnFocus.isConnected
    )
      returnFocus.focus({ preventScroll: true })
  })

  const handlePaneKeyDown = (event: KeyboardEvent): void => {
    if (props.headerDrawer || event.defaultPrevented) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      closePane()
      return
    }
    if (!props.narrow || event.key !== "Tab" || !paneRef) return
    const focusable = [
      ...paneRef.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]'
      ),
    ].filter((el) => {
      const collapsed = el.closest("details:not([open])")
      return (
        (el.tabIndex >= 0 || el.tagName === "SUMMARY") &&
        !el.closest("[hidden], [inert]") &&
        (!collapsed || el === collapsed.querySelector(":scope > summary")) &&
        el.getClientRects().length
      )
    })
    const first = focusable[0],
      last = focusable.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
  const restoreOverviewFocus = (remainingFrames: number): void => {
    cancelOverviewFocusRestore()
    if (!paneRef?.isConnected || chatPreview()) return
    if (overviewRef) overviewRef.scrollTop = overviewScrollTop
    const target =
      overviewFocus?.isConnected && overviewRef?.contains(overviewFocus)
        ? overviewFocus
        : closeRef
    if (!target?.isConnected) return
    if (!target.closest("[hidden], [inert]")) {
      target.focus({ preventScroll: true })
      if (document.activeElement === target) return
    }
    if (remainingFrames > 0 && typeof requestAnimationFrame === "function") {
      restoreOverviewFrame = requestAnimationFrame(() => {
        restoreOverviewFrame = 0
        restoreOverviewFocus(remainingFrames - 1)
      })
    }
  }
  const closeFilePreview = (): void => {
    runAfterSurfaceLeave(() => {
      setRightSidebarFullscreen(false)
      setRightSidebarDirectPreview(false)
      directory.showList()
      setRightPaneTab("files")
      setRightSidebarOpen(true)
      queueMicrotask(() => restoreOverviewFocus(6))
    })
  }
  const handleContactNavigate = (): void => {
    queueMicrotask(() => {
      if (rightPaneTab() === "files" && chatPreview()) return
      closeContextPane(directory.showList)
    })
  }
  const closePane = (): void => closeContextPane(directory.showList)
  const openPreviewInLibrary = (): void => {
    const target = chatPreview()
    if (!target) return
    runAfterSurfaceLeave(() => {
      setRightSidebarFullscreen(false)
      setRightSidebarDirectPreview(false)
      setRightSidebarOpen(false)
      showChat()
      requestFiles()
      requestFilePreview(target.artifactId, target.agentId)
    })
  }
  const { activeThreadId } = useThreads()

  return (
    <Dynamic
      component={props.headerDrawer ? "div" : "aside"}
      ref={(element: HTMLElement) => {
        paneRef = element
      }}
      onKeyDown={handlePaneKeyDown}
      class={[
        "context-pane flex min-h-0 min-w-0 flex-col overflow-hidden",
        {
          "relative z-20 row-end-3 border-l border-border bg-background":
            !props.headerDrawer,
          "col-start-1 row-start-2 is-narrow":
            !props.headerDrawer && props.narrow,
          "col-start-2 row-start-1": !props.headerDrawer && !props.narrow,
          "is-header-drawer": props.headerDrawer,
          "is-direct-preview": directPreview(),
        },
      ]}
      id={props.headerDrawer ? undefined : "v2-context-right-pane"}
      aria-label={
        props.headerDrawer
          ? undefined
          : directPreview()
            ? t(msg("File preview"))
            : t(msg("Chat details"))
      }
      role={props.headerDrawer ? undefined : "complementary"}
      data-testid="v2-context-right-pane"
    >
      <Show when={!directPreview() && !memoryAgent()}>
        <header class="context-pane__header">
          <div class="context-pane__title-row">
            <h2>
              <T>Chat details</T>
            </h2>
            <Show
              when={props.headerDrawer && !props.fullScreen && !chatPreview()}
            >
              <button
                type="button"
                class="context-pane__close"
                style={{ "margin-left": "auto" }}
                aria-label={
                  rightSidebarFullscreen()
                    ? t(msg("Exit full view"))
                    : t(msg("Expand chat details"))
                }
                onClick={() =>
                  setRightSidebarFullscreen(!rightSidebarFullscreen())
                }
              >
                {rightSidebarFullscreen() ? (
                  <Minimize2 size={16} />
                ) : (
                  <Maximize2 size={16} />
                )}
              </button>
            </Show>
            <Show
              when={
                !isThreadWindow() &&
                canPopOutThread(activeThreadId()) &&
                activeThreadId()
              }
            >
              {(threadId) => (
                <button
                  type="button"
                  class="context-pane__close"
                  style={{
                    "margin-left": props.headerDrawer ? undefined : "auto",
                  }}
                  aria-label={t(msg("Open chat in a new window"))}
                  title={t(msg("Open in new window"))}
                  onClick={() => {
                    void openThreadWindow(threadId()).then((opened) => {
                      if (!opened)
                        toast.error(
                          t(msg("Could not open the chat in a new window"))
                        )
                    })
                  }}
                >
                  <AppWindow class="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </Show>
            <button
              type="button"
              class="context-pane__close"
              ref={(element) => {
                closeRef = element
              }}
              aria-label={t(msg("Close chat details"))}
              onClick={closePane}
            >
              <X class="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>
      </Show>
      <section
        ref={(element) => {
          overviewRef = element
        }}
        class="context-overview"
        aria-label={t(msg("Chat details overview"))}
        onScroll={(event) => {
          if (!chatPreview()) overviewScrollTop = event.currentTarget.scrollTop
        }}
        onPointerDown={(event) => {
          if (chatPreview() || !(event.target instanceof Element)) return
          const focusable = event.target.closest<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]'
          )
          if (focusable && overviewRef?.contains(focusable))
            overviewFocus = focusable
        }}
        onFocusIn={(event) => {
          if (!chatPreview() && event.target instanceof HTMLElement)
            overviewFocus = event.target
        }}
        hidden={!!chatPreview() || !!memoryAgent()}
        inert={!!chatPreview() || !!memoryAgent()}
      >
        {/* On a desktop the message field beside this says it already. */}
        <Show when={!isDesktop() || rightSidebarFullscreen()}>
          <SharedAgentAccountNotice class="mx-0 justify-start px-2 pt-1 pb-3" />
        </Show>
        <ChatSearchMedia
          threadId={activeThreadId() ?? "main"}
          // A drawer over the chat would hide the message it just revealed.
          onRevealMessage={() => {
            if (props.headerDrawer || props.narrow) closePane()
          }}
        />
        <ThreadSubagents threadId={activeThreadId() ?? "main"} />
        {/* The computer opens in its own window; details step aside for it. */}
        <CloudComputerRow onOpen={closePane} />
        <Loading
          fallback={
            <p class="context-note" role="status">
              <T>Loading chat details…</T>
            </p>
          }
        >
          <ChatContactsSidebar
            detailContactId={contact()?.id}
            embeddedDetails
            onNavigate={handleContactNavigate}
            onOpenAgentMemory={(agent, displayName) =>
              setMemoryTarget({ agent, displayName, contactId: contact()?.id })
            }
            contextContent={<ChatMemorySavingToggle />}
            contextFooter={<ConversationMemories />}
          />
        </Loading>
      </section>
      <Show when={memoryAgent()}>
        {(agent) => (
          <Loading
            fallback={
              <p class="header-context-loading" role="status">
                <T>Loading chat details…</T>
              </p>
            }
          >
            <AgentMemoryView
              agentId={agent().id}
              name={memoryTarget()?.displayName() ?? agent().name}
              color={agentAccent(agent())}
              expanded={rightSidebarFullscreen()}
              onToggleExpanded={
                props.headerDrawer && !props.fullScreen
                  ? () => setRightSidebarFullscreen(!rightSidebarFullscreen())
                  : undefined
              }
              onBack={closeMemory}
              onClose={closePane}
            />
          </Loading>
        )}
      </Show>
      <Show when={chatPreview()}>
        <div
          id="v2-context-panel-files"
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <FilesRightPaneContent
            onBack={() => (directPreview() ? closePane() : closeFilePreview())}
            dismissStyle={directPreview() ? "close" : "back"}
            onFullscreenChange={setRightSidebarFullscreen}
            onOpenInLibrary={openPreviewInLibrary}
          />
        </div>
      </Show>
    </Dynamic>
  )
}
