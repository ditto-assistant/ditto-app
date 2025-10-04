import { useEffect, useState } from "react"
import Modal from "./Modal"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import { LoadingSpinner } from "../ui/loading/LoadingSpinner"
import { useTheme } from "@/components/theme-provider"
import "./MemoryNetwork.css"

export default function MemoryNetworkModal() {
  const { memories, loading, currentRootMemory } = useMemoryNetwork()
  const [isReady, setIsReady] = useState(false)
  const { theme } = useTheme()

  // Calculate effective theme for rendering (same as MemoriesNetworkGraph)
  const effectiveTheme =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme

  useEffect(() => {
    if (!loading && currentRootMemory && memories !== undefined) {
      setIsReady(true)
    } else {
      setIsReady(false)
    }
  }, [loading, memories, currentRootMemory])

  if (loading || !currentRootMemory) {
    return (
      <Modal id="memoryNetwork" title="Memory Network">
        <div className="w-full h-full min-h-[500px] flex flex-col items-center justify-center gap-4 bg-background">
          <LoadingSpinner size={50} inline={true} />
          <div className="text-muted-foreground">Loading memory network...</div>
        </div>
      </Modal>
    )
  }

  const rootNodeConfig = {
    id: currentRootMemory.id || "root-memory-node",
    label: (() => {
      if (!currentRootMemory.prompt) return "Memory"

      // Clean prompt text by replacing markdown image syntax with emoji
      let cleanPrompt = currentRootMemory.prompt
      if (
        cleanPrompt.includes("![") &&
        cleanPrompt.includes("](") &&
        cleanPrompt.includes(")")
      ) {
        cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
      }

      return (
        cleanPrompt.substring(0, 30) + (cleanPrompt.length > 30 ? "..." : "")
      )
    })(),
    title: (() => {
      if (!currentRootMemory.prompt) return "Central Memory: N/A"

      // Clean prompt text by replacing markdown image syntax with emoji
      let cleanPrompt = currentRootMemory.prompt
      if (
        cleanPrompt.includes("![") &&
        cleanPrompt.includes("](") &&
        cleanPrompt.includes(")")
      ) {
        cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
      }

      return `Central Memory: ${cleanPrompt}`
    })(),
    isQueryNode: false,
    originalMemory: currentRootMemory,
    color: "#FF5733",
  }

  return (
    <Modal id="memoryNetwork" title="Memory Network">
      <div
        className="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background"
        data-theme={effectiveTheme}
      >
        {isReady ? (
          <div className="flex-1 relative overflow-hidden">
            <MemoriesNetworkGraph
              memories={memories || []}
              rootNodeConfig={rootNodeConfig}
              context="chatfeed"
              // ChatFeed doesn't need search/reset since it's focused on a specific message
              onSearch={undefined}
              onReset={undefined}
              searchLoading={false}
            />
          </div>
        ) : (
          <div className="flex-1 relative overflow-hidden bg-background">
            <div className="w-full h-full min-h-[500px] flex flex-col items-center justify-center gap-4">
              <LoadingSpinner size={50} inline={true} />
              <div className="text-muted-foreground">
                {loading || !currentRootMemory
                  ? "Loading memory network..."
                  : "Preparing memory network..."}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
