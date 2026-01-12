import { Check, Eye, Loader2, Zap } from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
import { LLMModel } from "@/api/services"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAllServices } from "@/hooks/useAllServices"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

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
  const { isMobile } = getPlatformInfo()

  // Sort models: selected first, then by speed/intelligence
  const sortedModels = createMemo(() => {
    const models = promptModels()
    if (!models.length) return []

    const currentModel = modelPrefs.preferences?.mainModel
    return [...models].sort((a, b) => {
      // Selected model first
      if (a.name === currentModel) return -1
      if (b.name === currentModel) return 1
      // Then by intelligence (desc), then speed (desc)
      if (b.intelligenceLevel !== a.intelligenceLevel) {
        return b.intelligenceLevel - a.intelligenceLevel
      }
      return b.speedLevel - a.speedLevel
    })
  })

  const handleSelectModel = (modelName: string) => {
    if (modelName === modelPrefs.preferences?.mainModel) {
      props.onClose()
      return
    }
    triggerHaptic(VibrationPatterns.Success)
    modelPrefs.updatePreferences({ mainModel: modelName })
    props.onClose()
  }

  return (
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
                    onSelect={() => handleSelectModel(model.name)}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface ModelItemProps {
  model: LLMModel
  isSelected: boolean
  isPending: boolean
  onSelect: () => void
}

function ModelItem(props: ModelItemProps) {
  const getSpeedLabel = (level: number) => {
    if (level >= 5) return "Insane"
    if (level >= 4) return "Fast"
    if (level >= 3) return "Medium"
    return "Slow"
  }

  const hasVision = () => props.model.attachableImageCount > 0

  return (
    <button
      type="button"
      onClick={props.onSelect}
      class={cn(
        "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors",
        "hover:bg-accent focus:bg-accent focus:outline-none",
        props.isSelected && "bg-accent/50"
      )}
    >
      <div class="flex-1 min-w-0">
        <div class="font-medium truncate">{props.model.displayName}</div>
        <div class="flex items-center gap-2 mt-0.5">
          <span class="text-xs text-muted-foreground flex items-center gap-1">
            <Zap class="h-3 w-3" />
            {getSpeedLabel(props.model.speedLevel)}
          </span>
          <Show when={hasVision()}>
            <span class="text-xs text-muted-foreground flex items-center gap-1">
              <Eye class="h-3 w-3" />
              Vision
            </span>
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

export default ModelSwitchModal
