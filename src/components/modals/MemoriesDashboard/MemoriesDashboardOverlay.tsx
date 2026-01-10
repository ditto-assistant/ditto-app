import { RotateCcw, X } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import MemoriesDashboardContent from "./MemoriesDashboardContent"
import "@/components/modals/MemoryNetwork.css"

export default function MemoriesDashboardOverlay() {
  // Lift layout mode state to enable header button control
  const [dashboardLayoutMode, setDashboardLayoutMode] = createSignal<
    "compact" | "fullscreen"
  >("compact")

  // Track whether we're on the initial "Top Memory Subjects" view
  const [isTopSubjects, setIsTopSubjects] = createSignal(true)

  // Hold the reset function from the content component
  let resetFnRef: (() => void) | null = null

  const handleReset = () => {
    resetFnRef?.()
  }

  const handleCloseGraph = () => {
    setDashboardLayoutMode("compact")
  }

  // Back button for closing graph view (shown only in fullscreen mode)
  const backButton = () => (
    <Show when={dashboardLayoutMode() === "fullscreen"}>
      <Button
        variant="ghost"
        size="sm"
        onClick={handleCloseGraph}
        class="gap-1.5 text-muted-foreground hover:text-foreground"
      >
        <X class="h-4 w-4" />
        <span class="hidden sm:inline">Close Graph</span>
      </Button>
    </Show>
  )

  // Reset button (shown only in fullscreen mode, disabled when already on top subjects)
  const resetButton = () => (
    <Show when={dashboardLayoutMode() === "fullscreen"}>
      <Button
        variant="ghost"
        size="sm"
        onClick={handleReset}
        class="gap-1.5 text-muted-foreground hover:text-foreground"
        disabled={isTopSubjects()}
      >
        <RotateCcw class="h-4 w-4" />
        <span class="hidden sm:inline">Reset</span>
      </Button>
    </Show>
  )

  return (
    <Modal
      id="memories"
      title="Neural Memory Network"
      headerLeftContent={backButton()}
      headerRightContent={resetButton()}
    >
      <MemoriesDashboardContent
        dashboardLayoutMode={dashboardLayoutMode()}
        setDashboardLayoutMode={setDashboardLayoutMode}
        onTopSubjectsChange={setIsTopSubjects}
        onResetReady={(resetFn) => {
          resetFnRef = resetFn
        }}
      />
    </Modal>
  )
}
