import { Briefcase, UserCheck, X } from "lucide-solid"
import { createSignal } from "solid-js"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { ThreadSidebarContent } from "./ThreadSidebarContent"

interface MenuPanelContentProps {
  onClose: () => void
  /** Optional override for the personality button (desktop opens right sidebar tab) */
  onPersonality?: () => void
}

/**
 * Shared content for the left menu panel — used by both
 * the mobile ThreadDrawer and the desktop left sidebar.
 */
export function MenuPanelContent(props: MenuPanelContentProps) {
  const modal = useModal()
  const [threadsHeightPct, setThreadsHeightPct] = createSignal(45)

  const startDrag = (e: PointerEvent) => {
    e.preventDefault()
    const panelEl = (e.currentTarget as HTMLElement).closest(
      "[data-menu-panel]"
    ) as HTMLElement
    if (!panelEl) return
    const startY = e.clientY
    const startPct = threadsHeightPct()

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientY - startY
      const panelH = panelEl.clientHeight
      const newPct = Math.min(
        75,
        Math.max(20, startPct + (delta / panelH) * 100)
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
    if (props.onPersonality) {
      props.onPersonality()
    } else {
      track("personality_dashboard", { action: "view", entry: "drawer" })
      modal.createOpenHandler(ModalId.personalityAssessments)()
      props.onClose()
    }
  }

  return (
    <div class="flex flex-col h-full" data-menu-panel>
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
  )
}
