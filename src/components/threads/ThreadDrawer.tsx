import { Briefcase, UserCheck, X } from "lucide-solid"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { ThreadSidebarContent } from "./ThreadSidebarContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  const modal = useModal()
  const [threadsHeightPct, setThreadsHeightPct] = createSignal(45)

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

  const startDrag = (e: PointerEvent) => {
    e.preventDefault()
    const drawerEl = (e.currentTarget as HTMLElement).closest(
      "[role=dialog]"
    ) as HTMLElement
    const startY = e.clientY
    const startPct = threadsHeightPct()

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientY - startY
      const drawerH = drawerEl.clientHeight
      const newPct = Math.min(
        75,
        Math.max(20, startPct + (delta / drawerH) * 100)
      )
      setThreadsHeightPct(newPct)
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const handleArtifacts = () => {
    track("artifacts", { action: "view", entry: "drawer" })
    modal.createOpenHandler(ModalId.artifacts)()
    props.onClose()
  }

  const handlePersonality = () => {
    track("personality_dashboard", { action: "view", entry: "drawer" })
    modal.createOpenHandler(ModalId.personalityAssessments)()
    props.onClose()
  }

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
        {/* Header: Menu label + Artifacts + Personality + Close */}
        <div class="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <span class="font-semibold text-sm">Menu</span>
          <div class="flex items-center gap-2">
            <button
              onClick={handleArtifacts}
              class="p-1.5 hover:bg-muted rounded-md transition-colors"
              aria-label="Open Artifacts"
              title="Artifacts"
            >
              <Briefcase class="h-4 w-4 text-blue-400" />
            </button>
            <button
              onClick={handlePersonality}
              class="p-1.5 hover:bg-muted rounded-md transition-colors"
              aria-label="Open Personality"
              title="My Personality"
            >
              <UserCheck class="h-4 w-4 text-purple-400" />
            </button>
            <button
              onClick={props.onClose}
              class="p-1 hover:bg-muted rounded-md transition-colors"
              aria-label="Close menu"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Threads section — height controlled by drag */}
        <div
          style={{
            height: `${threadsHeightPct()}%`,
            transition: "height 0.1s ease",
          }}
          class="min-h-0 overflow-hidden border-b border-border"
        >
          <ThreadSidebarContent onClose={props.onClose} />
        </div>

        {/* Drag handle */}
        <div
          class="h-2 bg-border cursor-row-resize hover:bg-primary/40 transition-colors flex items-center justify-center shrink-0"
          onPointerDown={startDrag}
          aria-label="Drag to resize sections"
          role="separator"
        >
          <div class="w-8 h-0.5 rounded-full bg-muted-foreground/40" />
        </div>

        {/* Settings section — fills remaining height */}
        <div
          style={{
            height: `${100 - threadsHeightPct()}%`,
            transition: "height 0.1s ease",
          }}
          class="min-h-0 overflow-y-auto"
        >
          <SettingsSidebarContent onModalOpen={props.onClose} />
        </div>
      </div>
    </Portal>
  )
}
