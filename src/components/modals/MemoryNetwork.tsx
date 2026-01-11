import { Show } from "solid-js"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import { useTheme } from "@/components/theme-provider"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { getMemoryText } from "@/lib/memory-utils"
import { LoadingSpinner } from "../ui/loading/LoadingSpinner"
import Modal from "./Modal"
import "./MemoryNetwork.css"

export default function MemoryNetworkModal() {
  const { memories, loading, currentRootMemory } = useMemoryNetwork()
  const { theme } = useTheme()

  // Calculate effective theme for rendering (same as MemoriesNetworkGraph)
  const effectiveTheme = () => {
    const currentTheme = theme()
    return currentTheme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : currentTheme
  }

  const isReady = () =>
    !loading() && currentRootMemory() && memories() !== undefined

  const rootNodeConfig = () => {
    const memory = currentRootMemory()
    if (!memory) return null

    const { prompt } = getMemoryText(memory)

    return {
      id: memory.id || "root-memory-node",
      label: (() => {
        if (!prompt) return "Memory"

        // Clean prompt text by replacing markdown image syntax with emoji
        let cleanPrompt = prompt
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
        if (!prompt) return "Central Memory: N/A"

        // Clean prompt text by replacing markdown image syntax with emoji
        let cleanPrompt = prompt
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
      originalMemory: memory,
      color: "#FF5733",
    }
  }

  return (
    <Modal id="memoryNetwork" title="Memory Network">
      <div
        class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background"
        data-theme={effectiveTheme()}
      >
        <Show
          when={isReady()}
          fallback={
            <div class="flex-1 relative overflow-hidden bg-background">
              <div class="w-full h-full min-h-[500px] flex flex-col items-center justify-center gap-4">
                <LoadingSpinner size={50} inline={true} />
                <div class="text-muted-foreground">
                  {loading() || !currentRootMemory()
                    ? "Loading memory network..."
                    : "Preparing memory network..."}
                </div>
              </div>
            </div>
          }
        >
          <div class="flex-1 relative overflow-hidden">
            <MemoriesNetworkGraph
              memories={memories() || []}
              rootNodeConfig={rootNodeConfig()!}
              context="chatfeed"
              // ChatFeed doesn't need search/reset since it's focused on a specific message
              onSearch={undefined}
              onReset={undefined}
              searchLoading={false}
            />
          </div>
        </Show>
      </div>
    </Modal>
  )
}
