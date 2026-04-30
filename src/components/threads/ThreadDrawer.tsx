import { createEffect, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import { MenuPanelContent } from "./MenuPanelContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
  /** Optional override for personality button (desktop opens right sidebar tab) */
  onPersonality?: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  let drawerRef: HTMLDivElement | undefined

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
        aria-label={props.open ? "Threads and settings" : undefined}
        aria-hidden={!props.open}
        inert={!props.open}
      >
        <MenuPanelContent
          onClose={props.onClose}
          onPersonality={props.onPersonality}
        />
      </div>
    </Portal>
  )
}
