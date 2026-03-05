import { createEffect, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { cn } from "@/lib/utils"
import { MenuPanelContent } from "./MenuPanelContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
  /** Optional override for personality button (desktop opens right sidebar tab) */
  onPersonality?: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  // Close on Escape key
  createEffect(() => {
    if (!props.open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose()
    }
    document.addEventListener("keydown", handler)
    onCleanup(() => document.removeEventListener("keydown", handler))
  })

  // Prevent body scroll when open
  createEffect(() => {
    document.body.style.overflow = props.open ? "hidden" : ""
    onCleanup(() => {
      document.body.style.overflow = ""
    })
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
          "transition-transform duration-300 ease-in-out"
        )}
        style={{
          transform: props.open ? "translateX(0)" : "translateX(-100%)",
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Threads and settings"
      >
        <MenuPanelContent
          onClose={props.onClose}
          onPersonality={props.onPersonality}
        />
      </div>
    </Portal>
  )
}
