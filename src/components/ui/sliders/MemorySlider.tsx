import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { Info } from "lucide-solid"
import { Component, createEffect, createSignal, Index, Show } from "solid-js"
import { Button } from "@/components/ui/button"

interface MemorySliderProps {
  label: string
  values: number[]
  onChange: (newValues: number[]) => void
  min?: number
  max?: number
  step?: number
  onInfoClick?: () => void
  infoButtonRef?: (element: HTMLButtonElement) => void
  infoControls?: string
  infoExpanded?: boolean
  disabled?: boolean
}

export const MemorySlider: Component<MemorySliderProps> = (props) => {
  const min = props.min ?? 0
  const max = props.max ?? 10
  const step = props.step ?? 1
  const [localValues, setLocalValues] = createSignal<number[]>(props.values)

  // Keep local state in sync if parent props change (e.g. external reset)
  createEffect(() => {
    setLocalValues(props.values)
  })

  /**
   * Fires once the user releases the thumb (pure uncontrolled pattern).
   * No state updates during drag - slider manages its own internal state.
   */
  const handleSlideCommit = (index: number) => (newValue: number[]) => {
    navigator.vibrate?.(10)
    const value = newValue[0]
    const next = [...localValues()]
    next[index] = value
    setLocalValues(next)
    props.onChange(next)
  }

  const displayValues = () => localValues()

  return (
    <div class="p-4 mb-4 rounded-lg bg-muted/50 relative">
      <div class="flex justify-between items-center mb-2">
        <div class="flex items-center gap-2">
          <span class="font-semibold text-foreground">{props.label}</span>
          <Show when={props.onInfoClick}>
            <Button
              ref={props.infoButtonRef}
              variant="ghost"
              size="sm"
              class="h-11 w-11 p-0"
              aria-label={`Learn more about ${props.label}`}
              aria-haspopup="dialog"
              aria-controls={props.infoControls}
              aria-expanded={props.infoExpanded}
              onClick={(e) => {
                e.stopPropagation()
                props.onInfoClick?.()
              }}
            >
              <Info class="h-4 w-4" />
            </Button>
          </Show>
        </div>
      </div>

      <div class="flex flex-col gap-4">
        <Index each={displayValues()}>
          {(value, index) => (
            <div class="flex items-center gap-3">
              <div class="flex-1 flex items-center gap-2">
                <span class="text-xs text-muted-foreground w-6 text-center shrink-0">
                  {min}
                </span>
                <SliderPrimitive
                  defaultValue={[value()]}
                  onChangeEnd={handleSlideCommit(index)}
                  minValue={min}
                  maxValue={max}
                  step={step}
                  disabled={props.disabled}
                  aria-label={props.label}
                  class="relative flex w-full touch-none items-center select-none flex-1 data-[disabled]:opacity-50"
                >
                  <SliderPrimitive.Track class="bg-muted relative grow overflow-hidden rounded-full h-3 w-full">
                    <SliderPrimitive.Fill class="bg-primary absolute h-full" />
                  </SliderPrimitive.Track>
                  <SliderPrimitive.Thumb class="border-primary bg-background ring-ring/50 block size-7 shrink-0 rounded-full border-2 shadow-md transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50" />
                </SliderPrimitive>
                <span class="text-xs text-muted-foreground w-6 text-center shrink-0">
                  {max}
                </span>
              </div>
            </div>
          )}
        </Index>
      </div>
    </div>
  )
}
