import { merge, omit } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export interface DittoSweepGlyphProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width/height in px. */
  size?: number
  /** Lands the sweep as the finished smile face (see DittoLoader). */
  done?: boolean
}

/**
 * The loader's sweep mark: an arc that sweeps around an orbit sharing its
 * center with the D bowl's arc, so `done` lands it exactly as the smile.
 * Extracted so every "Ditto is working" state (DittoLoader, DittoThinking)
 * shares one animation instead of drifting into look-alikes.
 */
const DittoSweepGlyph = (props: DittoSweepGlyphProps) => {
  const merged = merge({ size: 40 }, props)
  const local = merged
  const rest = omit(merged, "size", "done", "class")

  return (
    <svg
      viewBox="0 0 76 76"
      width={local.size}
      height={local.size}
      class={cn(
        "ditto-spinner",
        local.done && "ditto-spinner-done",
        local.class
      )}
      aria-hidden="true"
      {...rest}
    >
      {/* The orbit: spinner track and, once done, the smile's arc */}
      <circle class="dl-orbit" cx="36.31" cy="36.31" r="30" pathLength="100" />
      {/* Smile corners, drawn upward as the eyes emerge. The arc's endpoints
          sit at y=36.31 (the 3 and 9 o'clock points, where the circle's
          tangent is exactly vertical — so a vertical bar joins it smoothly).
          Each bar overlaps 2 units past that point (down to y=38.31): just
          enough to bury the anti-alias hairline seam where two butt caps
          would otherwise abut, while staying short enough that the arc's
          outer edge — which departs from vertical only quadratically near
          the tangent point — hasn't visibly curved yet, so no straight
          notch appears. (4 units showed a kink; 0 showed the seam.) */}
      <path class="dl-bar dl-bar-1" d="M 6.28 38.31 V 18.05" pathLength="1" />
      <path class="dl-bar dl-bar-2" d="M 66.33 38.31 V 18.05" pathLength="1" />
      {/* Eyes: pop out of the smile ends, travel up, settle, wink */}
      <rect
        class="dl-eye dl-eye-1"
        x="19.53"
        y="0.2"
        width="12.71"
        height="12.71"
      />
      <rect
        class="dl-eye dl-eye-2"
        x="41.06"
        y="0.2"
        width="12.71"
        height="12.71"
      />
    </svg>
  )
}

export default DittoSweepGlyph
