/**
 * Mounts the app-wide pinch-to-resize-text gesture and its live readout.
 *
 * Render once, inside `AppearanceProvider`. The gesture previews by writing the
 * root font-size directly — appearance writes are debounced and persisted, so
 * driving them at touchmove rate would both lag the fingers and spam storage —
 * then commits the settled value through `setAppearance` on release, which is
 * what persists it and keeps the Settings slider in step.
 */
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useAppearance } from "@/components/appearance-provider"
import { attachPinchTextScale, textScalePercent } from "@/lib/pinchTextScale"

export function PinchTextScale() {
  const appearance = useAppearance()
  const [preview, setPreview] = createSignal<number | null>(null)

  onMount(() => {
    if (typeof document === "undefined") return
    // No touch input, no pinch. Avoids the listeners entirely on desktop.
    if (!window.matchMedia?.("(pointer: coarse)").matches) return

    let clearTimer: ReturnType<typeof setTimeout> | undefined

    const dispose = attachPinchTextScale(document, {
      getScale: () => appearance.appearance().textScale,
      onPreview: (scale) => {
        document.documentElement.style.fontSize = `${(scale * 100).toFixed(4)}%`
        setPreview(scale)
      },
      onCommit: (scale) => {
        appearance.setAppearance({ textScale: scale })
        setPreview(scale)
        clearTimeout(clearTimer)
        clearTimer = setTimeout(() => setPreview(null), 900)
      },
    })

    onCleanup(() => {
      clearTimeout(clearTimer)
      dispose()
    })
  })

  return (
    <Show when={preview()}>
      {(scale) => (
        <div
          class="pointer-events-none fixed inset-x-0 top-4 z-[100] flex justify-center"
          // The value is announced by the Settings slider, which is the
          // accessible way to reach it. Announcing every step of a gesture the
          // user is physically performing would only talk over them.
          aria-hidden="true"
        >
          <div class="rounded-full bg-foreground/85 px-4 py-1.5 text-sm font-medium text-background shadow-lg">
            {textScalePercent(scale())}%
          </div>
        </div>
      )}
    </Show>
  )
}

export default PinchTextScale
