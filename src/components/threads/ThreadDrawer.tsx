import { createEffect, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { FilesSurface } from "@/components/files/FilesSurface"
import { mainSurface, requestedFilesWorkspaceId } from "@/hooks/useHomeScreen"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import { useThreads } from "@/hooks/useThreads"
import { MenuPanelContent } from "./MenuPanelContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  let drawerRef: HTMLDivElement | undefined
  const { activeThreadId, sessions } = useThreads()
  const filesInitialWorkspaceId = () => {
    const requestedWorkspaceId = requestedFilesWorkspaceId()
    return requestedWorkspaceId === undefined
      ? activeThreadId()
      : requestedWorkspaceId
  }
  const isFilesDrawer = () => mainSurface() === "files"

  const getDefaultReturnFocusTarget = () =>
    document.querySelector<HTMLElement>(
      "[data-modal-return-focus-default='true']"
    )

  // Prevent body scroll when open
  createEffect(() => {
    document.body.style.overflow = props.open ? "hidden" : ""
    onCleanup(() => {
      document.body.style.overflow = ""
    })
  })

  createEffect(() => {
    if (!props.open || !drawerRef) return

    const activeElement = document.activeElement
    const returnFocusTo =
      activeElement instanceof HTMLElement &&
      activeElement !== document.body &&
      activeElement !== document.documentElement
        ? activeElement
        : getDefaultReturnFocusTarget()

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement: drawerRef,
      onClose: props.onClose,
      returnFocusTo,
    })

    onCleanup(() => {
      releaseFocusTrap()
    })
  })

  return (
    <Portal>
      {/* Backdrop */}
      <div
        class={cn(
          "fixed inset-0 z-[100] bg-background/80 transition-opacity duration-300",
          props.open
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        )}
        onClick={props.onClose}
        aria-hidden="true"
      />

      {/* Drawer panel */}
      <div
        ref={(drawer) => {
          drawerRef = drawer
        }}
        data-modal-root={props.open ? "true" : undefined}
        data-modal-z-index={props.open ? "101" : undefined}
        class={cn(
          "fixed left-0 top-0 bottom-0 z-[101] w-[85vw] max-w-[360px]",
          "bg-background border-r border-border flex flex-col",
          "transition-transform duration-300 ease-in-out",
          !props.open && "pointer-events-none"
        )}
        style={{
          transform: props.open ? "translateX(0)" : "translateX(-100%)",
          "padding-top": "env(safe-area-inset-top, 0px)",
        }}
        role={props.open ? "dialog" : undefined}
        aria-modal={props.open ? "true" : undefined}
        aria-label={
          props.open
            ? isFilesDrawer()
              ? "Files browser"
              : "Agents and settings"
            : undefined
        }
        aria-hidden={!props.open}
        inert={!props.open}
      >
        <Show
          when={isFilesDrawer()}
          fallback={
            <MenuPanelContent onClose={props.onClose} hidePrimaryNavigation />
          }
        >
          <div class="h-full min-h-0 overflow-hidden">
            <FilesSurface
              initialWorkspaceId={filesInitialWorkspaceId()}
              sessions={sessions()}
              embedded
              browserPaneEnabled
            />
          </div>
        </Show>
      </div>
    </Portal>
  )
}
