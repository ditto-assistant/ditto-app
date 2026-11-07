import { createUniqueId, merge, omit } from "solid-js"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

const GLYPH_EYE_TOP =
  "M 0 25.401a 6.356 6.356 0 1 0 12.712 0a 6.356 6.356 0 1 0 -12.712 0ZM 2.165 23.115a 1.905 1.905 0 1 0 3.81 0a 1.905 1.905 0 1 0 -3.81 0Z"
const GLYPH_EYE_BOTTOM =
  "M 0 46.928a 6.356 6.356 0 1 0 12.712 0a 6.356 6.356 0 1 0 -12.712 0ZM 2.165 44.642a 1.905 1.905 0 1 0 3.81 0a 1.905 1.905 0 1 0 -3.81 0Z"
const WORDMARK_EYE_TOP =
  "M 0 25.401a 8.5 8.5 0 1 0 17 0a 8.5 8.5 0 1 0 -17 0ZM 2.896 22.344a 2.547 2.547 0 1 0 5.095 0a 2.547 2.547 0 1 0 -5.095 0Z"
const WORDMARK_EYE_BOTTOM =
  "M 0 46.928a 8.5 8.5 0 1 0 17 0a 8.5 8.5 0 1 0 -17 0ZM 2.896 43.871a 2.547 2.547 0 1 0 5.095 0a 2.547 2.547 0 1 0 -5.095 0Z"

const BOWL_PATH = "M 24.35 6.49 H 36.11 A 30 30 0 0 1 36.11 66.54 H 24.35"
const T_PATH =
  "M 114.17 10.55 A 6.355 6.355 0 0 1 120.525 16.905 V 21.365 H 124.175 A 6.355 6.355 0 0 1 124.175 34.075 H 120.525 V 66.675 A 6.355 6.355 0 0 1 107.815 66.675 V 34.075 H 104.435 A 6.355 6.355 0 0 1 104.435 21.365 H 107.815 V 16.905 A 6.355 6.355 0 0 1 114.17 10.55 Z"
const T_DRAW_PATH = "M 104.435 27.72 H 124.175 M 114.17 16.905 V 66.675"

interface AccessibleMarkProps {
  /** Empty when an adjacent visible label already names the mark. */
  label?: string
}

export interface DittoWaveGlyphProps
  extends JSX.SvgSVGAttributes<SVGSVGElement>, AccessibleMarkProps {
  size?: number
  typeIn?: boolean
}

/** The rounded, avatar-eyed mark reserved for the wave-grid identity assets. */
export const DittoWaveGlyph = (props: DittoWaveGlyphProps) => {
  const merged = merge({ size: 192, label: "Ditto" }, props)
  const local = merged
  const rest = omit(merged, "size", "typeIn", "label", "class")

  return (
    <svg
      viewBox="-1.7 -1.5 76 76"
      width={local.size}
      height={local.size}
      class={cn(
        "ditto-wave-round-mark ditto-wave-round-glyph",
        local.typeIn && "is-assembling",
        local.class
      )}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : "true"}
      {...rest}
    >
      <g class="ditto-wave-eye ditto-wave-eye-1">
        <path fill-rule="evenodd" d={GLYPH_EYE_TOP} />
        <circle class="ditto-wave-eye-light" cx="4.07" cy="23.115" r="1.905" />
      </g>
      <g class="ditto-wave-eye ditto-wave-eye-2">
        <path fill-rule="evenodd" d={GLYPH_EYE_BOTTOM} />
        <circle class="ditto-wave-eye-light" cx="4.07" cy="44.642" r="1.905" />
      </g>
      <path
        class="ditto-wave-stroke ditto-wave-bowl"
        d={BOWL_PATH}
        stroke-width="13"
        pathLength="1"
      />
      <path
        class="ditto-wave-infill ditto-wave-bowl-infill"
        d={BOWL_PATH}
        stroke-width="0.76"
        pathLength="1"
      />
    </svg>
  )
}

export interface DittoWaveWordmarkProps
  extends JSX.SvgSVGAttributes<SVGSVGElement>, AccessibleMarkProps {
  animateIn?: boolean
  height?: number
}

/** Rounded launch wordmark with optically enlarged eyes and one-piece t forms. */
export const DittoWaveWordmark = (props: DittoWaveWordmarkProps) => {
  const merged = merge({ height: 48, label: "Ditto" }, props)
  const maskId = createUniqueId()
  const t1MaskId = `${maskId}-t1`
  const t2MaskId = `${maskId}-t2`
  const local = merged
  const rest = omit(merged, "animateIn", "height", "label", "class")

  return (
    <svg
      viewBox="0 0 226 76"
      width={(local.height * 226) / 76}
      height={local.height}
      class={cn(
        "ditto-wave-round-mark ditto-wave-round-wordmark",
        local.animateIn && "is-assembling",
        local.class
      )}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : "true"}
      {...rest}
    >
      <defs>
        <mask
          id={t1MaskId}
          maskUnits="userSpaceOnUse"
          maskContentUnits="userSpaceOnUse"
          x="96"
          y="8"
          width="38"
          height="68"
        >
          <path
            class="ditto-wave-t-mask-stroke ditto-wave-t-mask-stroke-1"
            d={T_DRAW_PATH}
            fill="none"
            stroke="white"
            stroke-width="16"
            stroke-linecap="round"
            stroke-linejoin="round"
            pathLength="1"
          />
        </mask>
        <mask
          id={t2MaskId}
          maskUnits="userSpaceOnUse"
          maskContentUnits="userSpaceOnUse"
          x="96"
          y="8"
          width="38"
          height="68"
        >
          <path
            class="ditto-wave-t-mask-stroke ditto-wave-t-mask-stroke-2"
            d={T_DRAW_PATH}
            fill="none"
            stroke="white"
            stroke-width="16"
            stroke-linecap="round"
            stroke-linejoin="round"
            pathLength="1"
          />
        </mask>
      </defs>
      <g class="ditto-wave-eye ditto-wave-eye-1">
        <path fill-rule="evenodd" d={WORDMARK_EYE_TOP} />
        <circle
          class="ditto-wave-eye-light"
          cx="5.4435"
          cy="22.344"
          r="2.547"
        />
      </g>
      <g class="ditto-wave-eye ditto-wave-eye-2">
        <path fill-rule="evenodd" d={WORDMARK_EYE_BOTTOM} />
        <circle
          class="ditto-wave-eye-light"
          cx="5.4435"
          cy="43.871"
          r="2.547"
        />
      </g>
      <path
        class="ditto-wave-stroke ditto-wave-bowl"
        d={BOWL_PATH}
        stroke-width="13"
        pathLength="1"
      />
      <path
        class="ditto-wave-stroke ditto-wave-i"
        d="M 85.92 40.465 V 66.875"
        stroke-width="12.55"
        pathLength="1"
      />
      <path
        class="ditto-wave-letter ditto-wave-t ditto-wave-t1"
        d={T_PATH}
        mask={`url(#${t1MaskId})`}
      />
      <g transform="translate(39.22 0)">
        <path
          class="ditto-wave-letter ditto-wave-t ditto-wave-t2"
          d={T_PATH}
          mask={`url(#${t2MaskId})`}
        />
      </g>
      <circle
        class="ditto-wave-stroke ditto-wave-o"
        cx="199.255"
        cy="49.788"
        r="19.02"
        stroke-width="13.88"
        pathLength="1"
      />
    </svg>
  )
}
