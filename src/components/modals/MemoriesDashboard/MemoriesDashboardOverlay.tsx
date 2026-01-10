import { ArrowLeft, RotateCcw } from "lucide-solid"
import { createSignal } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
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

  return (
    <Modal
      id="memories"
      title="Neural Memory Network"
      headerLeftContent={
        <Button
          variant="ghost"
          size="sm"
          onClick={handleCloseGraph}
          class={cn(
            "gap-1.5 text-muted-foreground hover:text-foreground transition-opacity",
            dashboardLayoutMode() !== "fullscreen" &&
              "opacity-0 pointer-events-none w-0 overflow-hidden"
          )}
        >
          <ArrowLeft class="h-4 w-4" />
          <span class="hidden sm:inline">Back</span>
        </Button>
      }
      headerRightContent={
        <Button
          variant="ghost"
          size="sm"
          onClick={handleReset}
          class={cn(
            "gap-1.5 text-muted-foreground hover:text-foreground transition-opacity",
            dashboardLayoutMode() !== "fullscreen" &&
              "opacity-0 pointer-events-none w-0 overflow-hidden"
          )}
          disabled={isTopSubjects()}
        >
          <RotateCcw class="h-4 w-4" />
          <span class="hidden sm:inline">Reset</span>
        </Button>
      }
    >
      <MemoriesDashboardContent
        getDashboardLayoutMode={dashboardLayoutMode}
        setDashboardLayoutMode={setDashboardLayoutMode}
        onTopSubjectsChange={setIsTopSubjects}
        onResetReady={(resetFn) => {
          resetFnRef = resetFn
        }}
      />
    </Modal>
  )
}
