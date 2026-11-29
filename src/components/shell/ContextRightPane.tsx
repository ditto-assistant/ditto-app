import { createEffect, lazy, Loading, onCleanup, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import ConversationContext, {
  ConversationMemories,
} from "./ConversationContext"
import { X } from "lucide-solid"
import { FilesRightPaneContent } from "@/components/files/FilesRightPane"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import {
  rightPaneTab,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { msg, T, useT } from "@/i18n"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { closeContextPane } from "./contextPaneNavigation"
import { useActiveChatContact } from "./useActiveChatContact"
import ChatSearchMedia from "./ChatSearchMedia"
import ChatMemorySavingToggle from "./ChatMemorySavingToggle"
import CloudComputerRow from "./CloudComputerRow"
import { useThreads } from "@/hooks/useThreads"
import "./ConversationContext.css"

const ChatContactsSidebar = lazy(() => import("./ChatContactsSidebar"))

export default function ContextRightPane(
  props: {
    narrow?: boolean
    headerDrawer?: boolean
  } = {}
) {
  const directory = useFilesDirectory()
  const hasChatPreview = () => !!directory.previewTarget()?.inChatDetails
  const t = useT()
  const contact = useActiveChatContact()
  let paneRef: HTMLElement | undefined
  let closeRef: HTMLButtonElement | undefined
  let overviewRef: HTMLElement | undefined
  let overviewFocus: HTMLElement | undefined
  let overviewScrollTop = 0
  const returnFocus =
    typeof document === "undefined" ? null : document.activeElement
  createEffect(
    () => props.narrow && !props.headerDrawer,
    (focus) => {
      if (focus) queueMicrotask(() => closeRef?.focus({ preventScroll: true }))
    }
  )
  onCleanup(() => {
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
  const closeFilePreview = (): void => {
    runAfterSurfaceLeave(() => {
      directory.showList()
      setRightPaneTab("files")
      setRightSidebarOpen(true)
      queueMicrotask(() => {
        if (!paneRef?.isConnected) return
        if (overviewRef) overviewRef.scrollTop = overviewScrollTop
        if (overviewFocus?.isConnected && overviewRef?.contains(overviewFocus))
          overviewFocus.focus({ preventScroll: true })
        else closeRef?.focus({ preventScroll: true })
      })
    })
  }
  const handleContactNavigate = (): void => {
    queueMicrotask(() => {
      if (rightPaneTab() === "files" && hasChatPreview()) return
      closeContextPane(directory.showList)
    })
  }
  const closePane = (): void => closeContextPane(directory.showList)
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
        },
      ]}
      id={props.headerDrawer ? undefined : "v2-context-right-pane"}
      aria-label={props.headerDrawer ? undefined : t(msg("Chat details"))}
      role={props.headerDrawer ? undefined : "complementary"}
      data-testid="v2-context-right-pane"
    >
      <header class="context-pane__header">
        <div class="context-pane__title-row">
          <h2>
            <T>Chat details</T>
          </h2>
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
      <section
        ref={(element) => {
          overviewRef = element
        }}
        class="context-overview"
        aria-label={t(msg("Chat details overview"))}
        onScroll={(event) => {
          if (!hasChatPreview())
            overviewScrollTop = event.currentTarget.scrollTop
        }}
        onFocusIn={(event) => {
          if (event.target instanceof HTMLElement) overviewFocus = event.target
        }}
        hidden={hasChatPreview()}
        inert={hasChatPreview()}
      >
        <ChatSearchMedia
          threadId={activeThreadId() ?? "main"}
          // A drawer over the chat would hide the message it just revealed.
          onRevealMessage={() => {
            if (props.headerDrawer || props.narrow) closePane()
          }}
        />
        {/* The computer opens in its own window; details step aside for it. */}
        <CloudComputerRow onOpen={closePane} />
        <Loading
          fallback={
            <p role="status">
              <T>Loading chat details…</T>
            </p>
          }
        >
          <ChatContactsSidebar
            detailContactId={contact()?.id}
            embeddedDetails
            onNavigate={handleContactNavigate}
            contextContent={
              <>
                <ChatMemorySavingToggle />
                <Loading
                  fallback={
                    <p role="status">
                      <T>Loading context…</T>
                    </p>
                  }
                >
                  <ConversationContext />
                </Loading>
              </>
            }
            contextFooter={<ConversationMemories />}
          />
        </Loading>
      </section>
      <Show when={hasChatPreview()}>
        <div
          id="v2-context-panel-files"
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <FilesRightPaneContent onBack={closeFilePreview} />
        </div>
      </Show>
    </Dynamic>
  )
}
