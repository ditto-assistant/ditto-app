import { createEffect, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { X } from "lucide-solid"
import { ThreadSidebarContent } from "./ThreadSidebarContent"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { cn } from "@/lib/utils"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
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
      <Show when={props.open}>
        <div
          class={cn(
            "fixed inset-0 z-[100] bg-black/50 transition-opacity duration-300",
            props.open ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
          onClick={props.onClose}
          aria-hidden="true"
        />
      </Show>

      {/* Drawer panel */}
      <div
        class={cn(
          "fixed left-0 top-0 bottom-0 z-[101] w-[85vw] max-w-[360px]",
          "bg-background border-r border-border flex flex-col",
          "transition-transform duration-300 ease-in-out",
          props.open ? "translate-x-0" : "-translate-x-full"
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Threads and settings"
      >
        {/* Close button */}
        <div class="flex items-center justify-between px-4 py-3 border-b border-border">
          <span class="font-semibold text-sm">Menu</span>
          <button
            onClick={props.onClose}
            class="p-1 hover:bg-muted rounded-md transition-colors"
            aria-label="Close menu"
          >
            <X class="h-5 w-5" />
          </button>
        </div>

        {/* Threads section - takes 55% */}
        <div class="flex-[0_0_55%] min-h-0 overflow-hidden border-b border-border">
          <ThreadSidebarContent onClose={props.onClose} />
        </div>

        {/* Settings section - takes 45%, scrollable */}
        <div class="flex-[0_0_45%] min-h-0 overflow-y-auto">
          <SettingsSidebarContent />
        </div>
      </div>
    </Portal>
  )
}
