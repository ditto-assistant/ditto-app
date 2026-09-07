import { Brain } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type { LLMModel } from "@/api/services"
import { modalPortalMount } from "@/components/ui/dialog"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { ReasoningEffort } from "@/types/llm"
import {
  REASONING_SLIDER_LABELS,
  reasoningSliderModel,
  SliderReasoningEffort,
} from "./model-picker-utils"

export interface ReasoningSliderProps {
  /** The selected model (drives which stops are available). */
  model: LLMModel | undefined
  value: ReasoningEffort
  onChange: (effort: SliderReasoningEffort) => void
  disabled?: boolean
  class?: string
}

/**
 * Range input from Light → Extra high over the efforts the selected model
 * supports. Hidden when the model has no reasoning control.
 */
export const ReasoningSlider: Component<ReasoningSliderProps> = (props) => {
  const t = useT()
  const slider = createMemo(() =>
    reasoningSliderModel(props.model, props.value)
  )
  const inputId = `reasoning-slider-${Math.random().toString(36).slice(2, 8)}`

  return (
    <Show when={slider().stops.length > 1}>
      <div
        class={cn("flex flex-col gap-1", props.class)}
        data-reasoning-slider="true"
      >
        <div class="flex items-center justify-between gap-2 text-xs">
          <label
            for={inputId}
            class="inline-flex items-center gap-1 font-medium text-muted-foreground"
          >
            <Brain class="h-3.5 w-3.5" aria-hidden="true" />
            {t("Reasoning")}
          </label>
          <span
            class="font-medium text-foreground"
            data-reasoning-slider-value={slider().value}
          >
            {slider().value ? t(REASONING_SLIDER_LABELS[slider().value!]) : ""}
          </span>
        </div>
        <input
          id={inputId}
          type="range"
          min={0}
          max={slider().stops.length - 1}
          step={1}
          value={slider().index}
          disabled={props.disabled}
          aria-label={t("Reasoning effort")}
          aria-valuetext={
            slider().value ? t(REASONING_SLIDER_LABELS[slider().value!]) : ""
          }
          class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary disabled:cursor-not-allowed"
          onInput={(event) => {
            const index = Number(event.currentTarget.value)
            const stop = slider().stops[index]
            if (stop) props.onChange(stop)
          }}
        />
        <div
          class="flex justify-between text-[10px] text-muted-foreground"
          aria-hidden="true"
        >
          <For each={slider().stops}>
            {(stop, index) => (
              <span
                class={cn(
                  index() === slider().index && "font-semibold text-foreground"
                )}
              >
                {t(REASONING_SLIDER_LABELS[stop])}
              </span>
            )}
          </For>
        </div>
      </div>
    </Show>
  )
}

/**
 * Compact "Reasoning · Medium" button that opens the slider in a popover
 * (CONTRACT R2.2 row 2). Hidden when the selected model has no reasoning
 * levels, exactly like the slider itself.
 */
export const ReasoningControl: Component<ReasoningSliderProps> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const slider = createMemo(() =>
    reasoningSliderModel(props.model, props.value)
  )
  const levelLabel = () => {
    const value = slider().value
    return value ? t(REASONING_SLIDER_LABELS[value]) : ""
  }

  return (
    <Show when={slider().stops.length > 1}>
      <Popover open={open()} onOpenChange={setOpen} placement="bottom-end">
        <PopoverTrigger
          class={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
            open() && "border-primary/50 text-foreground",
            props.class
          )}
          aria-label={t(msg("Reasoning effort: {{level}}"), {
            level: levelLabel(),
          })}
          title={t(msg("How hard the model thinks before answering"))}
          data-reasoning-trigger="true"
          data-reasoning-level={slider().value}
          disabled={props.disabled}
        >
          <Brain class="h-3.5 w-3.5" aria-hidden="true" />
          {/* Phones show the icon + level so row 2 fits; wider screens
              spell out "Reasoning · Level". */}
          <span class="whitespace-nowrap">
            <span class="hidden sm:inline">
              {t("Reasoning")}
              <span aria-hidden="true"> · </span>
            </span>
            <span class="text-foreground">{levelLabel()}</span>
          </span>
        </PopoverTrigger>
        <PopoverPortal mount={modalPortalMount()}>
          <PopoverContent
            class="z-[60] w-72 max-w-[calc(100vw-1.5rem)] p-3"
            data-reasoning-popover="true"
          >
            <ReasoningSlider
              model={props.model}
              value={props.value}
              onChange={props.onChange}
              disabled={props.disabled}
            />
          </PopoverContent>
        </PopoverPortal>
      </Popover>
    </Show>
  )
}
