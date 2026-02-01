import { X, Zap } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { MemorySlider } from "@/components/ui/sliders/MemorySlider"
import { DEFAULT_PREFERENCES, MEMORY_CONFIG } from "@/constants"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { MemoryVisualization } from "./MemoryVisualization"
import "./MemoryControlsModal.css"

const redirectToGeneralTab = () => {
  const generalTab = document.querySelector('.modal-tab[data-tab-id="general"]')
  if (generalTab) {
    ;(generalTab as HTMLElement).click()
  }
}

type MemoryControlsModalProps = {
  minimumTier?: number
  /** Whether to show the Memory Structure visualization diagram. Defaults to true. */
  showVisualization?: boolean
}

const MemoryControlsModal: Component<MemoryControlsModalProps> = (props) => {
  const minimumTier = () => props.minimumTier ?? 1
  const showVisualization = () => props.showVisualization ?? true
  // Don't destructure preferences - access via object to maintain getter reactivity
  const modelPrefs = useModelPreferences()
  const { updatePreferences } = modelPrefs
  // Don't destructure - access properties directly to maintain SolidJS reactivity
  const userQuery = useUser()

  const isLocked = () => (userQuery.data?.planTier || 0) < minimumTier()

  const handleShortTermChange = (newValues: number[]) => {
    if (!modelPrefs.preferences) return
    updatePreferences({
      memory: {
        ...modelPrefs.preferences!.memory,
        shortTermMemoryCount: newValues[0],
      },
    })
  }

  const handleLongTermChange = (newValues: number[]) => {
    if (!modelPrefs.preferences) return
    // Always keep exactly 2 levels
    const finalValues = newValues.slice(0, 2)
    while (finalValues.length < 2) {
      finalValues.push(0)
    }
    updatePreferences({
      memory: {
        ...modelPrefs.preferences!.memory,
        longTermMemoryChain: finalValues,
      },
    })
  }

  const [showShortTermInfo, setShowShortTermInfo] = createSignal(false)
  const [showLongTermInfo, setShowLongTermInfo] = createSignal(false)

  return (
    <Show when={modelPrefs.preferences}>
      <div class="memory-controls-content space-y-4">
        <div class="relative">
          <MemorySlider
            label="Short Term Memory"
            values={[modelPrefs.preferences!.memory.shortTermMemoryCount]}
            onChange={handleShortTermChange}
            min={MEMORY_CONFIG.shortTerm.min}
            max={MEMORY_CONFIG.shortTerm.max}
            step={MEMORY_CONFIG.shortTerm.step}
            onInfoClick={() => setShowShortTermInfo(true)}
            minimumTier={minimumTier()}
            disabled={modelPrefs.isPending}
          />
          <Show when={showShortTermInfo()}>
            <div class="absolute top-0 left-0 right-0 bg-background border rounded-lg p-4 shadow-lg z-10">
              <div class="flex justify-between items-start mb-2">
                <h4 class="font-semibold">Short Term Memory</h4>
                <Button
                  variant="ghost"
                  size="sm"
                  class="p-0 h-6 w-6"
                  onClick={() => setShowShortTermInfo(false)}
                >
                  <X class="h-4 w-4" />
                </Button>
              </div>
              <p class="text-sm text-muted-foreground">
                Controls how many of your recent conversation turns Ditto
                remembers. Higher values help Ditto maintain context over longer
                conversations. Each unit represents one complete exchange (your
                message + Ditto's response).
              </p>
            </div>
          </Show>
        </div>

        <div class="relative">
          <MemorySlider
            label="Long Term Memory"
            values={modelPrefs.preferences!.memory.longTermMemoryChain.slice(
              0,
              2
            )}
            onChange={handleLongTermChange}
            min={MEMORY_CONFIG.longTerm.min}
            max={MEMORY_CONFIG.longTerm.max}
            step={MEMORY_CONFIG.longTerm.step}
            onInfoClick={() => setShowLongTermInfo(true)}
            showLongTermLevels
            minimumTier={minimumTier()}
            disabled={modelPrefs.isPending}
          />
          <Show when={showLongTermInfo()}>
            <div class="absolute top-0 left-0 right-0 bg-background border rounded-lg p-4 shadow-lg z-10">
              <div class="flex justify-between items-start mb-2">
                <h4 class="font-semibold">Long Term Memory</h4>
                <Button
                  variant="ghost"
                  size="sm"
                  class="p-0 h-6 w-6"
                  onClick={() => setShowLongTermInfo(false)}
                >
                  <X class="h-4 w-4" />
                </Button>
              </div>
              <p class="text-sm text-muted-foreground">
                Retrieves relevant memories from your conversation history based
                on current topics. Level 1 searches your most relevant past
                conversations, while Level 2 searches deeper for additional
                context. Set either level to 0 to disable it.
              </p>
            </div>
          </Show>
        </div>

        {/* Memory Visualization - hidden in compact mode (e.g. sidebar) */}
        <Show when={showVisualization()}>
          <div class="bg-muted/50 rounded-lg p-4 mt-6">
            <h4 class="text-sm font-semibold mb-3 text-foreground">
              Memory Structure
            </h4>
            <div class="h-64">
              <MemoryVisualization
                shortTermCount={
                  modelPrefs.preferences?.memory?.shortTermMemoryCount ??
                  DEFAULT_PREFERENCES.memory.shortTermMemoryCount
                }
                longTermLevel1={
                  modelPrefs.preferences?.memory?.longTermMemoryChain?.[0] ??
                  DEFAULT_PREFERENCES.memory.longTermMemoryChain[0]
                }
                longTermLevel2={
                  modelPrefs.preferences?.memory?.longTermMemoryChain?.[1] ??
                  DEFAULT_PREFERENCES.memory.longTermMemoryChain[1]
                }
                isPending={modelPrefs.isPending}
                class="w-full h-full"
              />
            </div>
          </div>
        </Show>

        <Show when={isLocked()}>
          <div onClick={redirectToGeneralTab} class="upgrade-overlay">
            <Zap class="h-4 w-4" />
            <span>Upgrade to Spark to customize memory settings</span>
          </div>
        </Show>
      </div>
    </Show>
  )
}

export default MemoryControlsModal
