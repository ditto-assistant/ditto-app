import { ArrowLeft, Brain } from "lucide-solid"
import { createEffect, createMemo, createSignal, on, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId } from "@/hooks/useModal"
import { Subject } from "@/types/common"
import MemoriesDashboardContent, {
  DashboardView,
} from "./MemoriesDashboardContent"
import "@/components/modals/MemoryNetwork.css"

export default function MemoriesDashboardOverlay() {
  const { currentRootMemory, setCurrentRootMemory } = useMemoryNetwork({
    optional: true,
  })

  const [currentView, setCurrentView] = createSignal<DashboardView>({
    type: "home",
  })

  // When a root memory is set (from showMemoryNetwork), switch to graph view
  createEffect(
    on(currentRootMemory, (rootMemory) => {
      if (rootMemory) {
        setCurrentView({ type: "graph" })
      }
    })
  )

  const isHome = createMemo(() => currentView().type === "home")

  const handleBack = () => {
    const view = currentView()
    if (view.type === "graph" && currentRootMemory()) {
      setCurrentRootMemory(null)
    }
    if (view.type === "subjects") {
      // Go back to top-graph if we came from center node click
      setCurrentView({ type: "top-graph" })
      return
    }
    setCurrentView({ type: "home" })
  }

  const title = createMemo(() => {
    const view = currentView()
    switch (view.type) {
      case "home":
        return "Memories"
      case "search":
        return "Search Results"
      case "subject-profile":
        return (view as { type: "subject-profile"; subject: Subject }).subject
          .subjectText
      case "graph":
        return "Memory Network"
      case "top-graph":
        return "Memory Network"
      case "subjects":
        return "Top Subjects"
      default:
        return "Memories"
    }
  })

  return (
    <Modal
      id={ModalId.memories}
      title={title()}
      icon={<Brain class="h-5 w-5 text-cyan-500" />}
      headerLeftContent={
        <Show when={!isHome()}>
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
        currentView={currentView()}
        setCurrentView={setCurrentView}
        rootMemory={currentRootMemory()}
      />
    </Modal>
  )
}
