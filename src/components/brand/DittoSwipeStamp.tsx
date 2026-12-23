import { merge, omit } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export type DittoSwipeStampSide = "left" | "right"

export interface DittoSwipeStampProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  side: DittoSwipeStampSide
  /** Stamp text, e.g. "Later" or "Review". */
  label: string
  /**
   * Auto-loop the reveal (the onboarding coach animation) instead of
   * driving opacity from a live drag gesture.
   */
  coach?: boolean
}

/**
 * Ported from the v2-onboarding prototype's `.swipe-stamp` — a rotated,
 * bordered badge that stamps onto a card mid-swipe. Both sides stay
 * monochrome (var(--foreground)); left/right position and opposite tilt
 * are the only differentiators, so it never depends on color meaning.
 */
const DittoSwipeStamp = (props: DittoSwipeStampProps) => {
  const merged = merge({ coach: false }, props)
  const local = merged
  const rest = omit(merged, "side", "label", "coach", "class")

  return (
    <span
      class={cn(
        "ditto-swipe-stamp",
        local.side === "left" ? "ditto-stamp-left" : "ditto-stamp-right",
        local.coach &&
          (local.side === "left"
            ? "ditto-stamp-coach-left"
            : "ditto-stamp-coach-right"),
        local.class
      )}
      aria-hidden="true"
      {...rest}
    >
      {local.label}
    </span>
  )
}

export default DittoSwipeStamp
