import { mergeProps } from "solid-js"
import { cn } from "@/lib/utils"

interface PersonalityTraitProgressBarProps {
  value: number
  min?: number
  max?: number
  label: string
  trackClass: string
  fillClass: string
  widthPercent?: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

export default function PersonalityTraitProgressBar(
  props: PersonalityTraitProgressBarProps
) {
  const merged = mergeProps({ min: 0, max: 100 }, props)

  const value = () =>
    Number.isFinite(merged.value)
      ? clamp(merged.value, merged.min, merged.max)
      : merged.min

  const progressWidth = () => {
    if (typeof merged.widthPercent === "number") {
      return clamp(merged.widthPercent, 0, 100)
    }

    const range = merged.max - merged.min
    if (range <= 0) return 0

    return clamp(((value() - merged.min) / range) * 100, 0, 100)
  }

  return (
    <div
      role="progressbar"
      aria-label={merged.label}
      aria-valuenow={value()}
      aria-valuemin={merged.min}
      aria-valuemax={merged.max}
      class={cn(merged.trackClass)}
    >
      <div
        aria-hidden="true"
        class={cn(merged.fillClass)}
        style={{ width: `${progressWidth()}%` }}
      />
    </div>
  )
}
