import { Brain, Check, ImageIcon, Loader2, Zap } from "lucide-solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { LLMModel } from "@/api/services"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ModalId, useModal } from "@/hooks/useModal"
import { useAllServices } from "@/hooks/useAllServices"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"

const LONG_PRESS_DURATION = 400 // ms

interface ModelSwitchModalProps {
  isOpen: boolean
  onClose: () => void
}

/**
 * Quick model switch modal - a shortcut to Settings → Models
 * Opens from the chat input bar for fast model switching
 */
export function ModelSwitchModal(props: ModelSwitchModalProps) {
  const { promptModels, isLoadingPromptModels } = useAllServices()
  const modelPrefs = useModelPreferences()
  const userQuery = useUser()
  const { createOpenHandler } = useModal()
  const { isMobile } = getPlatformInfo()
  const openSettingsGeneral = createOpenHandler(ModalId.settings, "general")

  // Track which model's detail sheet is open (for long press)
  const [detailModel, setDetailModel] = createSignal<LLMModel | null>(null)

  // Models grouped by provider, sorted by intelligence within each group
  const PROVIDER_ORDER: string[] = [
    "google",
    "openai",
    "anthropic",
    "xai",
    "mistral",
    "meta",
    "cerebras",
    "moonshotai",
  ]

  const sortedModels = () => {
    const models = promptModels()
    if (!models.length) return []

    return [...models].sort((a, b) => {
      const aProvider = a.provider.toLowerCase()
      const bProvider = b.provider.toLowerCase()

      // Group by provider first
      if (aProvider !== bProvider) {
        const aIdx = PROVIDER_ORDER.indexOf(aProvider)
        const bIdx = PROVIDER_ORDER.indexOf(bProvider)
        return (
          (aIdx === -1 ? PROVIDER_ORDER.length : aIdx) -
          (bIdx === -1 ? PROVIDER_ORDER.length : bIdx)
        )
      }

      // Within same provider: intelligence (desc), then speed (desc)
      if (b.intelligenceLevel !== a.intelligenceLevel) {
        return b.intelligenceLevel - a.intelligenceLevel
      }
      return b.speedLevel - a.speedLevel
    })
  }

  const handleSelectModel = (modelName: string) => {
    if (modelName === modelPrefs.preferences?.mainModel) {
      props.onClose()
      return
    }
    track("settings", { action: "update", context: "model" })
    triggerHaptic(VibrationPatterns.Success)
    modelPrefs.updatePreferences({ mainModel: modelName })
    props.onClose()
  }

  const userTier = () => userQuery.data?.planTier ?? 0
  const isAccessible = (minimumTier: number) => minimumTier <= userTier()
  const hasLockedModels = () =>
    sortedModels().some((model) => !isAccessible(model.minimumTier))

  return (
    <>
      <Dialog
        open={props.isOpen}
        onOpenChange={(open) => !open && props.onClose()}
      >
        <DialogContent
          hideCloseButton={isMobile}
          class={cn(
            "flex flex-col gap-0 p-0 overflow-hidden",
            isMobile
              ? "fixed bottom-0 left-0 right-0 top-auto max-h-[70vh] w-full max-w-none rounded-t-2xl rounded-b-none border-t translate-x-0 translate-y-0"
              : "max-w-md max-h-[60vh]"
          )}
          style={
            isMobile
              ? {
                  "padding-bottom": "env(safe-area-inset-bottom)",
                }
              : undefined
          }
        >
          <DialogHeader class="px-4 py-3 border-b sticky top-0 bg-background z-10">
            <DialogTitle class="text-base font-semibold">Models</DialogTitle>
          </DialogHeader>

          <div class="flex-1 overflow-y-auto overscroll-contain">
            <Show
              when={!isLoadingPromptModels()}
              fallback={
                <div class="flex items-center justify-center py-12">
                  <Loader2 class="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              }
            >
              <div class="py-1">
                <For each={sortedModels()}>
                  {(model) => (
                    <ModelItem
                      model={model}
                      isSelected={
                        model.name === modelPrefs.preferences?.mainModel
                      }
                      isPending={
                        modelPrefs.isPending &&
                        modelPrefs.pendingModel === model.name
                      }
                      isAccessible={isAccessible(model.minimumTier)}
                      onSelect={() => {
                        if (isAccessible(model.minimumTier)) {
                          handleSelectModel(model.name)
                          return
                        }
                        triggerHaptic(VibrationPatterns.Warning)
                        props.onClose()
                        openSettingsGeneral()
                      }}
                      onLongPress={() => setDetailModel(model)}
                    />
                  )}
                </For>
              </div>
              <Show when={hasLockedModels()}>
                <div class="border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                  Upgrade to unlock stronger models. Spark plans can use Gemini
                  3.1 Flash Lite today.
                </div>
              </Show>
            </Show>
          </div>
        </DialogContent>
      </Dialog>

      {/* Model Details Dialog (triggered by long-press) */}
      <ModelDetails
        model={detailModel()}
        isOpen={!!detailModel()}
        onClose={() => setDetailModel(null)}
      />
    </>
  )
}

interface ModelItemProps {
  model: LLMModel
  isSelected: boolean
  isPending: boolean
  isAccessible: boolean
  onSelect: () => void
  onLongPress: () => void
}

function ModelItem(props: ModelItemProps) {
  const { isMobile } = getPlatformInfo()
  const imageCount = () => props.model.attachableImageCount

  // Long press handling
  let longPressTimer: ReturnType<typeof setTimeout> | null = null
  let isLongPress = false

  const handlePointerDown = () => {
    if (!isMobile) return
    isLongPress = false
    longPressTimer = setTimeout(() => {
      isLongPress = true
      triggerHaptic(HapticPattern.Medium)
      props.onLongPress()
    }, LONG_PRESS_DURATION)
  }

  const handlePointerUp = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  const handlePointerLeave = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  const handleClick = () => {
    if (isMobile && isLongPress) {
      isLongPress = false
      return
    }
    props.onSelect()
  }

  onCleanup(() => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
    }
  })

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerLeave}
      class={cn(
        "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors select-none",
        "focus:outline-none",
        !props.isAccessible && "opacity-55",
        props.isSelected
          ? "bg-accent" // Selected: strong highlight, matches checkmark
          : "hover:bg-accent/30" // Not selected: subtle hover only
      )}
    >
      <div
        class="w-8 h-8 rounded-md flex items-center justify-center shrink-0 p-1.5"
        style={{
          "background-color":
            VENDOR_COLORS[props.model.provider.toLowerCase() as Vendor] ||
            "#999",
        }}
      >
        {getModelIcon(
          props.model.displayName,
          props.model.provider.toLowerCase() as Vendor,
          "text-white"
        )}
      </div>
      <div class="flex-1 min-w-0">
        <div class="font-medium truncate">{props.model.displayName}</div>
        <Show when={!props.isAccessible}>
          <div class="mt-0.5 text-[11px] text-muted-foreground">
            Upgrade required
          </div>
        </Show>

        {/* Stats Row - speed, intelligence, image count */}
        <div class="flex items-center gap-3 mt-1 text-[10px] text-muted-foreground">
          {/* Speed stat */}
          <div class="flex items-center gap-1" title="Speed">
            <Zap class="w-3 h-3" />
            <div class="flex gap-0.5 h-1.5 items-center">
              <For each={Array.from({ length: 10 }, (_, i) => i)}>
                {(i) => (
                  <div
                    class={cn(
                      "w-0.5 h-1 rounded-full",
                      i < props.model.speedLevel
                        ? "bg-muted-foreground"
                        : "bg-muted-foreground/30"
                    )}
                  />
                )}
              </For>
            </div>
          </div>

          {/* Intelligence stat */}
          <div class="flex items-center gap-1" title="Intelligence">
            <Brain class="w-3 h-3" />
            <div class="flex gap-0.5 h-1.5 items-center">
              <For each={Array.from({ length: 10 }, (_, i) => i)}>
                {(i) => (
                  <div
                    class={cn(
                      "w-0.5 h-1 rounded-full",
                      i < props.model.intelligenceLevel
                        ? "bg-muted-foreground"
                        : "bg-muted-foreground/30"
                    )}
                  />
                )}
              </For>
            </div>
          </div>

          {/* Image attachment count */}
          <Show when={imageCount() > 0}>
            <div
              class="flex items-center gap-1"
              title={`Supports up to ${imageCount()} image attachments`}
            >
              <ImageIcon class="w-3 h-3" />
              <span class="font-mono">x{imageCount()}</span>
            </div>
          </Show>
        </div>
      </div>

      <div class="flex-shrink-0 w-5 h-5">
        <Show
          when={!props.isPending}
          fallback={<Loader2 class="h-5 w-5 animate-spin text-primary" />}
        >
          <Show when={props.isSelected}>
            <Check class="h-5 w-5 text-primary" />
          </Show>
        </Show>
      </div>
    </button>
  )
}
