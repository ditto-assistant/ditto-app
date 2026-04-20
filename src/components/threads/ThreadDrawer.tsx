import { createEffect, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { cn } from "@/lib/utils"
import { MenuPanelContent } from "./MenuPanelContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
  /** Optional override for personality button (desktop opens right sidebar tab) */
  onPersonality?: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  let wasOpen = false
  let returnFocusTo: HTMLElement | null = null
  let restoreTimeoutId: number | null = null

  const getDefaultReturnFocusTarget = () =>
    document.querySelector<HTMLElement>(
      "[data-modal-return-focus-default='true']"
    )

  const isRestorableFocusTarget = (element: HTMLElement | null) => {
    if (!element) return false
    if (
      element === document.body ||
      element === document.documentElement ||
      !element.isConnected
    ) {
      return false
    }
    if (element.closest("[aria-hidden='true'], [inert]")) return false

    const style = window.getComputedStyle(element)
    return style.display !== "none" && style.visibility !== "hidden"
  }

  // Close on Escape key
  createHotkey(
    "Escape",
    () => props.onClose(),
    () => ({ enabled: props.open })
  )

  // Prevent body scroll when open
  createEffect(() => {
    document.body.style.overflow = props.open ? "hidden" : ""
    onCleanup(() => {
      document.body.style.overflow = ""
    })
  })

  createEffect(() => {
    if (restoreTimeoutId) {
      window.clearTimeout(restoreTimeoutId)
      restoreTimeoutId = null
    }

    if (props.open && !wasOpen) {
      const activeElement = document.activeElement
      returnFocusTo =
        activeElement instanceof HTMLElement &&
        activeElement !== document.body &&
        activeElement !== document.documentElement
          ? activeElement
          : getDefaultReturnFocusTarget()
    }

    if (!props.open && wasOpen) {
      restoreTimeoutId = window.setTimeout(() => {
        restoreTimeoutId = null

        if (document.querySelector("[data-modal-root='true']")) return

        const target = isRestorableFocusTarget(returnFocusTo)
          ? returnFocusTo
          : getDefaultReturnFocusTarget()

        if (target && isRestorableFocusTarget(target)) {
          target.focus()
        }
      }, 0)
    }

    wasOpen = props.open
  })

  onCleanup(() => {
    if (restoreTimeoutId) {
      window.clearTimeout(restoreTimeoutId)
    }
  })

  return (
    <Portal>
      {/* Backdrop */}
      <div
        class={cn(
          "fixed inset-0 z-[100] bg-black/50 transition-opacity duration-300",
          props.open
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        )}
        onClick={props.onClose}
        aria-hidden="true"
      />

      {/* Drawer panel */}
      <div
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
