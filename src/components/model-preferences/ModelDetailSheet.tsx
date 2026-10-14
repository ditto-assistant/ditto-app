import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { ChevronRight, ImageIcon, Sparkles, XIcon } from "lucide-solid"
import { Component, Show } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { Badge } from "@/components/ui/badge"
import { msg, T, useT, Var } from "@/i18n"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { VENDOR_COLORS } from "@/lib/vendor-utils"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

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
    <Dialog
      open={props.isOpen}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent
        hideCloseButton
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocusAfterModalClose(props.returnFocusTo)
        }}
        class="p-4 sm:max-w-lg"
      >
        <Show when={props.model}>
          {(model) => (
            <div class="space-y-4">
              {/* Header: Model Name + Close */}
              <div class="flex items-start justify-between gap-2">
                <div class="flex-1 min-w-0">
                  <DialogTitle class="font-semibold text-lg truncate">
                    {model().displayName}
                  </DialogTitle>
                  <DialogDescription class="sr-only">
                    <T>
                      Quick details for <Var>{model().displayName}</Var>
                    </T>
                  </DialogDescription>
                  <p class="text-sm text-muted-foreground">
                    {model().provider} • {model().modelFlavor}
                  </p>
                </div>
                <DialogClose
                  class="flex size-11 items-center justify-center rounded-full hover:bg-muted transition-colors"
                  aria-label={t(msg("Close {{name}} details"), {
                    name: model().displayName,
                  })}
                >
                  <XIcon class="w-5 h-5 text-muted-foreground" />
                </DialogClose>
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
      </DialogContent>
    </Dialog>
  )
}
