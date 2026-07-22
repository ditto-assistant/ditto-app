import { type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export interface DittoGlyphProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width/height in px. */
  size?: number
  /**
   * Rotate 90°: the D becomes the upright smiley — square eyes over the
   * smile bowl. The face form of the same mark.
   */
  face?: boolean
  /** Colon dots trade places in an orbital swap — working. Overrides wink. */
  thinking?: boolean
  /** Type the glyph in on mount, terminal-style (parts pop in sequence). */
  typeIn?: boolean
  /** The colon blinks every few seconds — the D winks. */
  wink?: boolean
  /**
   * Accessible name. Defaults to "Ditto"; pass an empty string when the mark
   * is decorative and an adjacent label already names it.
   */
  label?: string
}

/**
 * The Ditto Glyph: a D whose stem is a colon — geometry ported 1:1 from the
 * production wordmark asset (Ditto.svg, ":D" portion). Two square dots
 * complete an open bowl, reading as the brand D, a terminal prompt
 * (D: — the Ditto directory), and a smiley at once. Strictly monochrome:
 * foreground on background in both themes.
 */
const DittoGlyph = (props: DittoGlyphProps) => {
  const merged = mergeProps({ size: 32, label: "Ditto" }, props)
  const [local, rest] = splitProps(merged, [
    "size",
    "face",
    "thinking",
    "typeIn",
    "wink",
    "label",
    "class",
  ])

  return (
    <svg
      viewBox="-1.7 -1.5 76 76"
      width={local.size}
      height={local.size}
      class={cn(
        "ditto-glyph",
        local.face && "ditto-smiley",
        local.wink && "ditto-wink",
        local.thinking && "ditto-glyph-thinking",
        local.typeIn && "ditto-glyph-type-in",
        local.class
      )}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : true}
      {...rest}
    >
      {/* The colon — the D's stem, prompt dots, smiley eyes */}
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
      {/* The open bowl that the colon completes into a D */}
      <path
        class="ditto-bowl"
        d="M 17.85 6.49 H 36.11 A 30 30 0 0 1 36.11 66.54 H 17.85"
        stroke-width="13"
        pathLength="1"
      />
    </svg>
  )
}

export default DittoGlyph
