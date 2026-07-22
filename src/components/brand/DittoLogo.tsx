import { type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export type DittoLogoSize = "sm" | "md" | "lg"

const HEIGHTS: Record<DittoLogoSize, number> = {
  sm: 24,
  md: 32,
  lg: 48,
}

export interface DittoLogoProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  size?: DittoLogoSize
  /** Accessible name; pass an empty string when an adjacent label names it. */
  label?: string
  /** Assemble the wordmark on mount: parts pop, draw, and drop in sequence. */
  animateIn?: boolean
  /** The colon blinks every few seconds — the D winks. */
  wink?: boolean
}

/**
 * The Ditto wordmark, ported 1:1 from the production asset (Ditto.svg) with
 * every part as a separate node so it can assemble and wink. Letterforms:
 * square colon-stem D, dotless i, blocky t's with bottom-right feet, and a
 * round o with baseline overshoot. Fills/strokes are token-driven, strictly
 * monochrome in both themes.
 */
const DittoLogo = (props: DittoLogoProps) => {
  const merged = mergeProps(
    { size: "md" as DittoLogoSize, label: "Ditto" },
    props
  )
  const [local, rest] = splitProps(merged, [
    "size",
    "animateIn",
    "wink",
    "label",
    "class",
  ])
  const height = () => HEIGHTS[local.size]

  return (
    <svg
      viewBox="0 0 226 76"
      width={(height() * 226) / 76}
      height={height()}
      class={cn(
        "ditto-glyph ditto-wordmark",
        local.wink && "ditto-wink",
        local.animateIn && "ditto-assemble",
        local.class
      )}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : true}
      {...rest}
    >
      {/* D — the colon stem + open bowl */}
      <rect
        class="ditto-dot ditto-dot-1"
        x="0"
        y="19.045"
        width="12.712"
        height="12.712"
      />
      <rect
        class="ditto-dot ditto-dot-2"
        x="0"
        y="40.572"
        width="12.712"
        height="12.712"
      />
      <path
        class="ditto-stroke-part ditto-bowl"
        d="M 17.85 6.49 H 36.11 A 30 30 0 0 1 36.11 66.54 H 17.85"
        stroke-width="13"
        pathLength="1"
      />
      {/* i — no tittle, just the stem */}
      <path
        class="ditto-stroke-part ditto-i-stem"
        d="M 85.92 34.19 V 73.15"
        stroke-width="12.55"
        pathLength="1"
      />
      {/* t t — winged crossbars and a square foot flicking bottom-right */}
      <path
        class="ditto-stroke-part ditto-t1-stem"
        d="M 114.17 10.55 V 73.03"
        stroke-width="12.71"
        pathLength="1"
      />
      <path
        class="ditto-stroke-part ditto-t1-bar"
        d="M 98.08 27.72 H 130.53"
        stroke-width="12.71"
        pathLength="1"
      />
      <rect
        class="ditto-foot ditto-t1-foot"
        x="120"
        y="60.31"
        width="10.53"
        height="12.72"
      />
      <path
        class="ditto-stroke-part ditto-t2-stem"
        d="M 153.39 10.55 V 73.03"
        stroke-width="12.71"
        pathLength="1"
      />
      <path
        class="ditto-stroke-part ditto-t2-bar"
        d="M 137.3 27.72 H 169.75"
        stroke-width="12.71"
        pathLength="1"
      />
      <rect
        class="ditto-foot ditto-t2-foot"
        x="159.22"
        y="60.31"
        width="10.53"
        height="12.72"
      />
      {/* o — round ring with baseline overshoot */}
      <circle
        class="ditto-stroke-part ditto-o"
        cx="199.255"
        cy="49.788"
        r="19.02"
        stroke-width="13.88"
        pathLength="1"
      />
    </svg>
  )
}

export default DittoLogo
