import { merge, omit } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export interface DittoGestureCoachProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Stops the loop once the user has actually swiped. */
  dismissed?: boolean
}

/**
 * Ported from the v2-onboarding prototype's `.gesture-coach` — a touch dot
 * that bounces left/right along a trail to teach a swipe gesture before the
 * user tries it. Purely decorative; pair with a visible instruction for
 * screen readers.
 */
const DittoGestureCoach = (props: DittoGestureCoachProps) => {
  const merged = merge({ dismissed: false }, props)
  const local = merged
  const rest = omit(merged, "dismissed", "class")

  return (
    <div
      aria-hidden="true"
      class={cn(
        "ditto-gesture-coach",
        local.dismissed && "ditto-gesture-dismissed",
        local.class
      )}
      {...rest}
    >
      <span class="ditto-gesture-trail" />
      <span class="ditto-gesture-touch" />
    </div>
  )
}

export default DittoGestureCoach
