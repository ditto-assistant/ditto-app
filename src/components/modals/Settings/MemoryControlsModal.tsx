import { X } from "@/components/v2/V2AppIcons"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { MemorySlider } from "@/components/ui/sliders/MemorySlider"
import {
  V2SettingsGroup,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { MEMORY_CONFIG } from "@/constants"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { msg, T, useT } from "@/i18n"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import "./MemoryControlsModal.css"

const MemoryControlsModal: Component = () => {
  const t = useT()
  // Don't destructure preferences - access via object to maintain getter reactivity
  const modelPrefs = useModelPreferences()
  const { updatePreferences } = modelPrefs

  const handleShortTermChange = (newValues: number[]) => {
    if (!modelPrefs.preferences) return
    withScrollPreservation(() => {
      updatePreferences({
        memory: {
          ...modelPrefs.preferences!.memory,
          shortTermMemoryCount: newValues[0],
        },
      })
    })
  }

  const [showShortTermInfo, setShowShortTermInfo] = createSignal(false)

  return (
    <Show when={modelPrefs.preferences}>
      <V2SettingsPage>
        <V2SettingsGroup
          title={<T>Conversation context</T>}
          description={
            <T>Choose how much recent conversation Ditto keeps in view.</T>
          }
          bodyClass="v2-settings-form-body"
        >
          <div class="memory-controls-content relative">
            <MemorySlider
              label={t(msg("Short Term Memory"))}
              values={[modelPrefs.preferences!.memory.shortTermMemoryCount]}
              onChange={handleShortTermChange}
              min={MEMORY_CONFIG.shortTerm.min}
              max={MEMORY_CONFIG.shortTerm.max}
              step={MEMORY_CONFIG.shortTerm.step}
              onInfoClick={() => setShowShortTermInfo(true)}
              disabled={modelPrefs.isPending}
            />
            {/* Always-visible scale explainer so users understand the 0–15 range
              without having to open the info popover (see #1508). */}
            <p class="-mt-2 px-1 text-xs leading-5 text-muted-foreground">
              <T>
                Each step keeps one more recent turn (your message plus Ditto's
                reply) in active context.
              </T>{" "}
              <span class="text-foreground">0</span>{" "}
              <T>turns off short-term recall;</T>{" "}
              <span class="text-foreground">15</span>{" "}
              <T>
                is the maximum. Higher values give Ditto more context but can
                make responses slightly slower.
              </T>
            </p>
            <Show when={showShortTermInfo()}>
              <div class="v2-settings-info-popover absolute left-0 right-0 top-0 z-10 border bg-background p-4">
                <div class="flex justify-between items-start mb-2">
                  <h4 class="font-semibold">
                    <T>Short Term Memory</T>
                  </h4>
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
                  <T>
                    Controls how many of your recent conversation turns Ditto
                    remembers. Higher values help Ditto maintain context over
                    longer conversations. Each unit represents one complete
                    exchange (your message + Ditto's response).
                  </T>
                </p>
              </div>
            </Show>
          </div>
        </V2SettingsGroup>

        <p class="v2-settings-footnote">
          <T>
            Long-term memory is automatically optimized using learned retrieval
            weights. Ditto dynamically ranks your past conversations by
            relevance, recency, and frequency to find the best context for each
            message.
          </T>
        </p>
      </V2SettingsPage>
    </Show>
  )
}

export default MemoryControlsModal
