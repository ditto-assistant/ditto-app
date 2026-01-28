import { debounce } from "perfect-debounce"
import { Accessor, createEffect, onCleanup } from "solid-js"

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
  textAreaRef: Accessor<HTMLTextAreaElement | null>,
  options: UseAutoResizeTextareaOptions
): void {
  const { maxHeight = 200, debounceMs = 100, onScrollChange } = options

  createEffect(() => {
    // Access options.value to track changes and trigger resize when content changes
    void options.value

    let rafId: number | null = null

    const autoResizeTextarea = () => {
      const element = textAreaRef()
      if (!element) return

      const ta = element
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
      rafId = requestAnimationFrame(() => {
        autoResizeTextarea()
      })
    }, debounceMs)

    debouncedResize()

    onCleanup(() => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
    })
  })
}
