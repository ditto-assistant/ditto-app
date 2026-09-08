import { Check, ChevronDown } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { findModelIndexEntry } from "@/api/modelIndex"
import { DEFAULT_MODEL_POLICY } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { modalPortalMount } from "@/components/ui/dialog"
import { useModelIndex } from "@/hooks/useModelIndex"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { ModelPicker } from "./ModelPicker"

export interface ModelNameFieldProps {
  /** Pinned model name; `""` means "no pin" (backend / parent default). */
  value: string
  onChange: (name: string) => void
  /** Shown on the trigger while `value` is empty, and as the clear option's label. */
  placeholder?: string
  /** Offer a "use the default" option that writes `""`. */
  allowDefault?: boolean
  filterModel?: (model: LLMModel) => boolean
  disabled?: boolean
  class?: string
}

/**
 * ModelNameField is the "pick one model name" control for table rows and
 * forms (inference endpoint alias/kind/route tables, recipe steps,
 * automations). It is the unified `ModelPicker` behind a compact trigger:
 * the trigger shows the pinned model's display name (or the placeholder), and
 * opening it reveals a compact picker with fusion/keys/routing/reasoning
 * hidden so only the model list remains.
 *
 * The trigger label comes from the backend model index — one shared, warm
 * query that already covers every catalog. It deliberately does not mount a
 * `useAllServices()` catalog per field: a table of fields (endpoint routes)
 * would otherwise spin up nine query observers each and eagerly page the
 * catalog, and the resulting refetch of the shared infinite query flipped the
 * nearest Suspense boundary (the Settings surface) on every page success.
 */
export const ModelNameField: Component<ModelNameFieldProps> = (props) => {
  const t = useT()
  const modelIndex = useModelIndex()
  const [open, setOpen] = createSignal(false)

  const selected = createMemo(() =>
    findModelIndexEntry(
      modelIndex.isSuccess ? modelIndex.data : undefined,
      props.value
    )
  )
  const placeholder = () => props.placeholder ?? t(msg("Backend default"))
  const policy = createMemo(() => ({
    ...DEFAULT_MODEL_POLICY,
    model: props.value,
  }))

  const choose = (name: string) => {
    props.onChange(name)
    setOpen(false)
  }

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="bottom-start">
      <PopoverTrigger
        as="button"
        type="button"
        disabled={props.disabled}
        data-model-name-field
        aria-label={t(msg("Choose model"))}
        class={cn(
          "inline-flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2 text-left text-xs shadow-xs transition-colors",
          "hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-50",
          props.class
        )}
      >
        <span
          class={cn(
            "min-w-0 truncate",
            !props.value && "text-muted-foreground",
            props.value && !selected() && "font-mono"
          )}
          data-model-name-field-label
        >
          {selected()?.displayName ?? (props.value || placeholder())}
        </span>
        <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPortal mount={modalPortalMount()}>
        <PopoverContent
          class="z-[60] flex w-[min(92vw,26rem)] flex-col overflow-hidden p-0"
          data-model-name-field-popover
        >
          <div class="flex h-[min(28rem,70vh)] min-h-0 flex-col">
            <Show when={props.allowDefault}>
              <button
                type="button"
                data-model-name-field-default
                onClick={() => choose("")}
                class={cn(
                  "flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left text-xs transition-colors hover:bg-muted/50",
                  !props.value && "bg-primary/5 font-medium"
                )}
              >
                <span class="min-w-0 truncate">{placeholder()}</span>
                <Show when={!props.value}>
                  <Check class="size-3.5 shrink-0 text-primary" />
                </Show>
              </button>
            </Show>
            <ModelPicker
              variant="compact"
              features={{
                fusion: false,
                keys: false,
                routing: false,
                reasoning: false,
                filters: false,
                stars: true,
              }}
              value={policy()}
              onChange={() => {}}
              onSelectModel={(model) => choose(model.name)}
              filterModel={props.filterModel}
              autoFocusSearch
              class="min-h-0 flex-1"
            />
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export default ModelNameField
