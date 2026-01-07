import { Info, Zap } from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Index,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { useUser } from "@/hooks/useUser"
import { cn } from "@/lib/utils"

interface MemorySliderProps {
  label: string
  values: number[]
  onChange: (newValues: number[]) => void
  min?: number
  max?: number
  step?: number
  debounceMs?: number
  onInfoClick?: () => void
  showLongTermLevels?: boolean
  minimumTier?: number
}

function useDebounce<T>(
  callback: (...args: T[]) => void,
  delay: number
): [(...args: T[]) => void, () => boolean] {
  let timeoutRef: ReturnType<typeof setTimeout> | null = null
  const [isSaving, setIsSaving] = createSignal(false)

  const debouncedCallback = (...args: T[]) => {
    if (timeoutRef) {
      clearTimeout(timeoutRef)
    }
    setIsSaving(true)
    timeoutRef = setTimeout(() => {
      callback(...args)
      setIsSaving(false)
      console.log("debouncedCallback", args)
    }, delay)
  }

  return [debouncedCallback, isSaving]
}

export const MemorySlider: Component<MemorySliderProps> = (props) => {
  const userQuery = useUser()
  const [localValues, setLocalValues] = createSignal<number[]>(props.values)

  // Debounced callback to avoid spamming the API. Only called on *commit*.
  const [debouncedOnChange] = useDebounce(
    props.onChange,
    props.debounceMs ?? 500
  )

  // Keep local state in sync if parent props change (e.g. external reset)
  createEffect(() => {
    setLocalValues(props.values)
  })

  const isLocked = () =>
    props.minimumTier !== undefined &&
    (userQuery.data?.planTier || 0) < props.minimumTier!

  /**
   * Fires on every slide movement -- updates local UI only.
   * We purposefully do *not* call the debounced API hook here to
   * keep the component snappy while dragging.
   */
  const handleSlideChange = (index: number) => (newValue: number[]) => {
    const value = newValue[0]
    // Functional update to avoid stale closures
    setLocalValues((prev) => {
      const next = [...prev]
      next[index] = value
      return next
    })
  }

  /**
   * Fires once the user releases the thumb. This is the place to
   * propagate the change upstream (debounced).
   */
  const handleSlideCommit = (index: number) => (newValue: number[]) => {
    const value = newValue[0]
    setLocalValues((prev) => {
      const next = [...prev]
      next[index] = value
      // Debounce API call on commit only
      debouncedOnChange(next)
      return next
    })
  }

  // Ensure we always have exactly 2 values for long-term memory
  const displayValues = () => {
    const vals = localValues()
    return props.showLongTermLevels
      ? [...vals.slice(0, 2), ...(vals.length < 2 ? [0] : [])]
      : vals
  }

  const min = () => props.min ?? 0
  const max = () => props.max ?? 10
  const step = () => props.step ?? 1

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
                  {min()}
                </span>
                <Slider
                  defaultValue={[value()]}
                  onValueChange={handleSlideChange(index)}
                  onValueCommit={handleSlideCommit(index)}
                  min={min()}
                  max={max()}
                  step={step()}
                  disabled={isLocked()}
                  class="flex-1"
                />
                <span class="text-xs text-muted-foreground w-4 text-center">
                  {max()}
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
