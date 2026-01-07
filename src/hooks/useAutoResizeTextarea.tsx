import { debounce } from "perfect-debounce"
import { createEffect, RefObject } from "solid-js"

interface UseAutoResizeTextareaOptions {
  value: string
  maxHeight?: number
  debounceMs?: number
  onScrollChange?: (hasScroll: boolean) => void
}

/**
 * Hook to automatically resize a textarea based on its content.
 * Uses debouncing to prevent excessive DOM updates.
 */
export function useAutoResizeTextarea(
  textAreaRef: RefObject<HTMLTextAreaElement | null>,
  options: UseAutoResizeTextareaOptions
): void {
  const { value, maxHeight = 200, debounceMs = 100, onScrollChange } = options

  // value is intentionally in deps to trigger resize when content changes,
  // even though it's not directly read in the effect body
  // biome-ignore lint/correctness/useExhaustiveDependencies: value triggers resize on content change
  createEffect(() => {
    const autoResizeTextarea = () => {
      if (!textAreaRef.current) return

      const ta = textAreaRef.current
      const currentHeight = ta.clientHeight

      // Reset height to auto to get accurate scrollHeight
      ta.style.height = "auto"
      const newHeight = Math.min(ta.scrollHeight, maxHeight)

      // Only update if height actually changed to prevent unnecessary DOM updates
      if (currentHeight !== newHeight) {
        ta.style.height = `${newHeight}px`
        if (onScrollChange) {
          onScrollChange(ta.scrollHeight > newHeight)
        }
      }
    }

    const debouncedResize = debounce(() => {
      requestAnimationFrame(() => {
        autoResizeTextarea()
      })
    }, debounceMs)

    debouncedResize()
  }, [value, maxHeight, debounceMs, onScrollChange, textAreaRef])
}
