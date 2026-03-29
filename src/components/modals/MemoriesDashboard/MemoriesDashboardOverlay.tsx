import { ArrowLeft, Brain } from "lucide-solid"
import { createEffect, createMemo, createSignal, on, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import {
  requestedDashboardView,
  setRequestedDashboardView,
} from "@/hooks/useHomeScreen"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId, useModal } from "@/hooks/useModal"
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

  const modal = useModal()

  // When a root memory is set (from showMemoryNetwork), switch to graph view
  createEffect(
    on(currentRootMemory, (rootMemory) => {
      if (rootMemory) {
        setCurrentView({ type: "graph" })
      }
    })
  )

  // Consume requested dashboard view (e.g. from WelcomeDashboard stat cards on mobile)
  createEffect(() => {
    const modalState = modal.getModalState(ModalId.memories)
    if (modalState) {
      const reqView = requestedDashboardView()
      if (reqView) {
        setRequestedDashboardView(null)
        if (typeof reqView === "string") {
          setCurrentView({ type: reqView } as DashboardView)
        } else {
          setCurrentView(reqView as DashboardView)
        }
      }
    }
  })

  const isHome = createMemo(() => currentView().type === "home")

  const handleBack = () => {
    const view = currentView()
    if (view.type === "graph" && currentRootMemory()) {
      setCurrentRootMemory(null)
    }
    if (view.type === "subjects") {
      setCurrentView({ type: "home" })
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
      case "subject-graph":
        return `${(view as { type: "subject-graph"; subject: Subject }).subject.subjectText} — Graph`
      case "subjects":
        return "Top Subjects"
      case "external-memories":
        return "External Memories"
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
        <Show
          when={
            !isHome() &&
            currentView().type !== "subject-profile" &&
            currentView().type !== "graph" &&
            currentView().type !== "top-graph" &&
            currentView().type !== "subject-graph"
          }
        >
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
