import { ArrowLeft, Brain } from "lucide-solid"
import { createEffect, createMemo, createSignal, on, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId } from "@/hooks/useModal"
import MemoriesDashboardContent from "./MemoriesDashboardContent"
import "@/components/modals/MemoryNetwork.css"

export default function MemoriesDashboardOverlay() {
  // Use optional mode since MemoriesDashboardOverlay renders inside ModalProvider's
  // ErrorBoundary (via LazyShow). Without optional: true, if context is somehow
  // unavailable the throw is caught by ErrorBoundary and shows "Failed to Load Modal".
  const { currentRootMemory, setCurrentRootMemory } = useMemoryNetwork({
    optional: true,
  })

  // Lift layout mode state to enable header button control
  const [dashboardLayoutMode, setDashboardLayoutMode] = createSignal<
    "compact" | "fullscreen"
  >("compact")

  // When a root memory is set (from showMemoryNetwork), switch to fullscreen mode
  createEffect(
    on(currentRootMemory, (rootMemory) => {
      if (rootMemory) {
        setDashboardLayoutMode("fullscreen")
      }
    })
  )

  // Check if we're in root memory mode (viewing a specific memory's network)
  const isRootMemoryMode = createMemo(() => currentRootMemory() !== null)

  const handleBack = () => {
    if (isRootMemoryMode()) {
      // Clear root memory and return to compact subject list
      setCurrentRootMemory(null)
      setDashboardLayoutMode("compact")
    } else {
      // Normal behavior - just go back to compact mode
      setDashboardLayoutMode("compact")
    }
  }

  return (
    <Modal
      id={ModalId.memories}
      title="Neural Memory Network"
      icon={<Brain class="h-5 w-5 text-cyan-500" />}
      headerLeftContent={
        <Show when={dashboardLayoutMode() === "fullscreen"}>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleBack}
            class="gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft class="h-4 w-4" />
            <span class="hidden sm:inline">Back</span>
          </Button>
        </Show>
      }
    >
      <MemoriesDashboardContent
        getDashboardLayoutMode={dashboardLayoutMode}
        setDashboardLayoutMode={setDashboardLayoutMode}
        rootMemory={currentRootMemory()}
      />
    </Modal>
  )
}
