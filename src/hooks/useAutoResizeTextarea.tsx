import { Accessor, createEffect } from "solid-js"

interface UseAutoResizeTextareaOptions {
  /** The draft, read reactively so every change re-measures the field. */
  value: Accessor<string>
  maxHeight?: number
  debounceMs?: number
  onScrollChange?: (hasScroll: boolean) => void
  /** Runs right after the hook writes the field's height, in the same frame. */
  onResize?: (textarea: HTMLTextAreaElement) => void
}

/**
 * Hook to automatically resize a textarea based on its content.
 * Uses debouncing to prevent excessive DOM updates.
 *
 * Engines with CSS `field-sizing: content` (Chromium) size the field
 * themselves, so this only runs where that is missing (WebKit before 26).
 * There the stylesheet's max-height still caps the inline height.
 */
export function useAutoResizeTextarea(
  textAreaRef: Accessor<HTMLTextAreaElement | null>,
  options: UseAutoResizeTextareaOptions
): void {
  const {
    maxHeight = 200,
    debounceMs = 100,
    onScrollChange,
    onResize,
  } = options
  const sizedByCss =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("field-sizing", "content")

  createEffect(
    () => [options.value(), textAreaRef()] as const,
    () => {
      if (sizedByCss) return
      let rafId: number | null = null

      const autoResizeTextarea = () => {
        const element = textAreaRef()
        if (!element) return

        const ta = element
        const currentHeight = ta.clientHeight

        // Reset height to auto to get accurate scrollHeight, then always
        // write it back: left at auto, the field falls to its one row.
        ta.style.height = "auto"
        const newHeight = Math.min(ta.scrollHeight, maxHeight)
        ta.style.height = `${newHeight}px`
        onResize?.(ta)

        if (currentHeight !== newHeight && onScrollChange) {
          onScrollChange(ta.scrollHeight > newHeight)
        }
      }

      const timerId = setTimeout(() => {
        rafId = requestAnimationFrame(() => {
          autoResizeTextarea()
        })
      }, debounceMs)

      return () => {
        clearTimeout(timerId)
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
        }
      }
    }
  )
}
