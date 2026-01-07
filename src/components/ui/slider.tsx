import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { ComponentProps, createMemo } from "solid-js"

import { cn } from "@/lib/utils"

function Slider({
  class: className,
  defaultValue,
  value,
  minValue = 0,
  maxValue = 100,
  onChangeEnd,
  ...props
}: ComponentProps<typeof SliderPrimitive>) {
  const _values = createMemo(() =>
    Array.isArray(value)
      ? value
      : Array.isArray(defaultValue)
        ? defaultValue
        : [minValue, maxValue]
  )

  // Create a custom handler for value commit (when user releases the slider)
  const handleValueCommit = (values: number[]) => {
    // Vibrate when value is committed to provide tactile feedback
    navigator.vibrate?.(10)

    // Call the original handler if it exists
    onChangeEnd?.(values)
  }

  return (
    <SliderPrimitive
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      minValue={minValue}
      maxValue={maxValue}
      onChangeEnd={handleValueCommit}
      class={cn(
        "relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50 data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-44 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        class={cn(
          "bg-muted relative grow overflow-hidden rounded-full data-[orientation=horizontal]:h-1.5 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1.5"
        )}
      >
        <SliderPrimitive.Fill
          data-slot="slider-range"
          class={cn(
            "bg-primary absolute data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
          )}
        />
      </SliderPrimitive.Track>
      {Array.from({ length: _values().length }, (_, index) => (
        <SliderPrimitive.Thumb
          key={index}
          data-slot="slider-thumb"
          index={index}
          class="border-primary bg-background ring-ring/50 block size-4 shrink-0 rounded-full border shadow-sm transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
        />
      ))}
    </SliderPrimitive>
  )
}

export { Slider }
