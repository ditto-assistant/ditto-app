/**
 * Mounts the app-wide pinch-to-resize-text gesture and its settled receipt.
 *
 * Render once, inside `AppearanceProvider`. The gesture previews by writing the
 * root font-size directly — appearance writes are debounced and persisted, so
 * driving them at touchmove rate would both lag the fingers and spam storage —
 * then commits the settled value through `setAppearance` on release, which is
 * what persists it and keeps the Settings slider in step.
 */
import { onCleanup, onMount } from "solid-js"
import { useAppearance } from "@/components/appearance-provider"
import { msg, useT } from "@/i18n"
import { attachPinchTextScale, textScalePercent } from "@/lib/pinchTextScale"
import { toast } from "@/lib/toast"

const TEXT_SIZE_RECEIPT_ID = "text-size"

export function PinchTextScale() {
  const appearance = useAppearance()
  const t = useT()

  onMount(() => {
    if (typeof document === "undefined") return
    // No touch input, no pinch. Avoids the listeners entirely on desktop.
    if (!window.matchMedia?.("(pointer: coarse)").matches) return

    let published = false

    const dispose = attachPinchTextScale(document, {
      getScale: () => appearance.appearance().textScale,
      onPreview: (scale) => {
        document.documentElement.style.fontSize = `${(scale * 100).toFixed(4)}%`
      },
      onCommit: (scale) => {
        appearance.setAppearance({ textScale: scale })
        // The changing text is the live preview. Announce one settled value,
        // rather than replacing an aria-live message on every finger movement.
        toast.info(
          t(msg("Text size · {{percent}}%"), {
            percent: textScalePercent(scale),
          }),
          {
            id: TEXT_SIZE_RECEIPT_ID,
            duration: 3000,
            retention: "transient",
          }
        )
        published = true
      },
    })

    onCleanup(() => {
      dispose()
      if (published) toast.dismiss(TEXT_SIZE_RECEIPT_ID)
    })
  })

  return null
}

export default PinchTextScale
