import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { Info, Zap } from "lucide-solid"
import { Component, createEffect, createSignal, Index, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useUser } from "@/hooks/useUser"
import { cn } from "@/lib/utils"

interface MemorySliderProps {
  label: string
  values: number[]
  onChange: (newValues: number[]) => void
  min?: number
  max?: number
  step?: number
  onInfoClick?: () => void
  showLongTermLevels?: boolean
  minimumTier?: number
  disabled?: boolean
}

export const MemorySlider: Component<MemorySliderProps> = (props) => {
  const min = props.min ?? 0
  const max = props.max ?? 10
  const step = props.step ?? 1
  const userQuery = useUser()
  const [localValues, setLocalValues] = createSignal<number[]>(props.values)

  // Keep local state in sync if parent props change (e.g. external reset)
  createEffect(() => {
    setLocalValues(props.values)
  })

  const isLocked = () =>
    props.minimumTier !== undefined &&
    (userQuery.data?.planTier || 0) < props.minimumTier!

  const isDisabled = () => isLocked() || props.disabled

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

  // Ensure we always have exactly 2 values for long-term memory
  const displayValues = () => {
    const vals = localValues()
    return props.showLongTermLevels
      ? [...vals.slice(0, 2), ...(vals.length < 2 ? [0] : [])]
      : vals
  }

  return (
    <div
      class={cn(
        "p-4 mb-4 rounded-lg bg-muted/50 relative",
        isLocked() && "opacity-50"
      )}
    >
      <div class="flex justify-between items-center mb-2">
        <div class="flex items-center gap-2">
          <span class="font-semibold text-foreground">{props.label}</span>
          <Show when={props.onInfoClick}>
            <Button
              variant="ghost"
              size="sm"
              class="p-0 h-6 w-6"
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
              <Show when={props.showLongTermLevels}>
                <div class="text-sm text-muted-foreground min-w-[60px]">
                  Level {index + 1}
                </div>
              </Show>
              <div class="flex-1 flex items-center gap-2">
                <span class="text-xs text-muted-foreground w-4 text-center">
                  {min}
                </span>
                <SliderPrimitive
                  defaultValue={[value()]}
                  onChangeEnd={handleSlideCommit(index)}
                  minValue={min}
                  maxValue={max}
                  step={step}
                  disabled={isDisabled()}
                  aria-label={
                    props.showLongTermLevels
                      ? `${props.label} Level ${index + 1}`
                      : props.label
                  }
                  class="relative flex w-full touch-none items-center select-none flex-1 data-[disabled]:opacity-50"
                >
                  <SliderPrimitive.Track class="bg-muted relative grow overflow-hidden rounded-full h-3 w-full">
                    <SliderPrimitive.Fill class="bg-primary absolute h-full" />
                  </SliderPrimitive.Track>
                  <SliderPrimitive.Thumb class="border-primary bg-background ring-ring/50 block size-7 shrink-0 rounded-full border-2 shadow-md transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50" />
                </SliderPrimitive>
                <span class="text-xs text-muted-foreground w-4 text-center">
                  {max}
                </span>
              </div>
            </div>
          )}
        </Index>
      </div>

      <Show when={isLocked()}>
        <div class="absolute inset-0 flex items-center justify-center rounded-lg cursor-pointer bg-black/5 backdrop-blur-[1px]">
          <div class="flex items-center gap-2 bg-background/80 py-2 px-4 rounded-md">
            <Zap class="h-4 w-4 text-yellow-500" />
            <span class="text-sm">Upgrade required</span>
          </div>
        </div>
      </Show>
    </div>
  )
}
