import { Dialog as DialogPrimitive } from "@kobalte/core/dialog"
import { ChevronRight, ImageIcon, Sparkles, XIcon } from "lucide-solid"
import { Component, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Badge } from "@/components/ui/badge"
import { msg, T, useT, Var } from "@/i18n"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { VENDOR_COLORS } from "@/lib/vendor-utils"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

const MODEL_DETAIL_SHEET_Z_INDEX = 50

interface ModelDetailSheetProps {
  model: LLMModel | ImageModel | null
  isOpen: boolean
  onClose: () => void
  onViewDetails: () => void
  returnFocusTo?: HTMLElement | null
}

export const ModelDetailSheet: Component<ModelDetailSheetProps> = (props) => {
  const t = useT()
  const provider = () =>
    props.model ? (props.model.provider.toLowerCase() as Vendor) : "openai"
  const vendorColor = () => VENDOR_COLORS[provider()] || "var(--primary)"

  const isLLMModel = () => props.model && "attachableImageCount" in props.model
  const imageCount = () =>
    isLLMModel() ? (props.model as LLMModel).attachableImageCount : 0

  return (
    <DialogPrimitive
      open={props.isOpen}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogPrimitive.Portal
        mount={document.getElementById("modal-root") ?? document.body}
      >
        <DialogPrimitive.Overlay class="fixed inset-0 z-50 bg-background/80 data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0" />
        <DialogPrimitive.Content
          data-modal-root="true"
          data-modal-z-index={String(MODEL_DETAIL_SHEET_Z_INDEX)}
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(props.returnFocusTo)
          }}
          class={cn(
            "fixed bottom-0 left-0 right-0 z-50",
            "bg-background border-t rounded-t-2xl shadow-xl",
            "p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]",
            "data-[expanded]:animate-in data-[closed]:animate-out",
            "data-[closed]:slide-out-to-bottom data-[expanded]:slide-in-from-bottom",
            "duration-300"
          )}
        >
          {/* Drag Handle */}
          <div class="flex justify-center mb-3">
            <div class="w-10 h-1 bg-muted-foreground/30 rounded-full" />
          </div>

          <Show when={props.model}>
            {(model) => (
              <div class="space-y-4">
                {/* Header: Model Name + Close */}
                <div class="flex items-start justify-between gap-2">
                  <div class="flex-1 min-w-0">
                    <DialogPrimitive.Title class="font-semibold text-lg truncate">
                      {model().displayName}
                    </DialogPrimitive.Title>
                    <DialogPrimitive.Description class="sr-only">
                      <T>
                        Quick details for <Var>{model().displayName}</Var>
                      </T>
                    </DialogPrimitive.Description>
                    <p class="text-sm text-muted-foreground">
                      {model().provider} • {model().modelFlavor}
                    </p>
                  </div>
                  <DialogPrimitive.CloseButton
                    class="p-1 rounded-full hover:bg-muted transition-colors"
                    aria-label={t(msg("Close {{name}} details"), {
                      name: model().displayName,
                    })}
                  >
                    <XIcon class="w-5 h-5 text-muted-foreground" />
                  </DialogPrimitive.CloseButton>
                </div>

                {/* Class Badge + Image Capability */}
                <div class="flex items-center justify-between gap-2">
                  <Badge
                    class="text-xs uppercase tracking-wider font-semibold border"
                    style={{
                      "background-color": "var(--muted)",
                      "border-color": vendorColor(),
                      color: "var(--foreground)",
                    }}
                  >
                    {model().characterClass}
                  </Badge>
                  <Show when={imageCount() > 0}>
                    <div
                      class="flex items-center gap-1.5 text-sm text-muted-foreground"
                      title={t(msg("Supports up to {{n}} image attachments"), {
                        n: imageCount(),
                      })}
                    >
                      <ImageIcon class="w-4 h-4" />
                      <span class="font-mono">x{imageCount()}</span>
                    </div>
                  </Show>
                </div>

                {/* Special Ability */}
                <div class="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                  <Sparkles class="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                  <p class="text-sm text-foreground leading-relaxed">
                    {model().specialAbility}
                  </p>
                </div>

                {/* View Details Button */}
                <button
                  type="button"
                  onClick={() => {
                    props.onClose()
                    props.onViewDetails()
                  }}
                  class={cn(
                    "flex items-center justify-between w-full",
                    "p-3 rounded-lg bg-primary/10 hover:bg-primary/20",
                    "text-sm font-medium transition-colors"
                  )}
                >
                  <span>
                    <T>View Full Details</T>
                  </span>
                  <ChevronRight class="w-5 h-5" />
                </button>
              </div>
            )}
          </Show>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive>
  )
}
