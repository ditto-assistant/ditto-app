import { type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export interface DittoGlyphProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width/height in px. */
  size?: number
  /**
   * Marks a use as the face/smiley variant. Kept for call-site compatibility;
   * Paper Ditto is already an upright face in every context.
   */
  face?: boolean
  /** Adds the thinking treatment. Overrides wink at V2 call sites. */
  thinking?: boolean
  /** Retained for compatibility with animated brand call sites. */
  typeIn?: boolean
  /** Enables the living-face treatment at call sites that opt into it. */
  wink?: boolean
  /**
   * Accessible name. Defaults to "Ditto"; pass an empty string when the mark
   * is decorative and an adjacent label already names it.
   */
  label?: string
}

/**
 * Paper Ditto: the canonical Ditto smile/icon. The source SVG stays intact in
 * public assets so avatars, metadata, and component instances all render the
 * same brain-fold chat bubble instead of drifting into separate copies.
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
      viewBox="0 0 96 96"
      width={local.size}
      height={local.size}
      class={cn(
        "ditto-glyph",
        "ditto-paper-mark",
        local.face && "ditto-smiley",
        local.wink && "ditto-wink",
        local.thinking && "ditto-glyph-thinking",
        local.typeIn && "ditto-glyph-type-in",
        local.class
      )}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : true}
      data-ditto-mark="paperditto"
      {...rest}
    >
      {/* SVG <image> rasterizes the referenced file statically at t=0, where
          the animated mark's entrance still holds everything at opacity 0 —
          embed the frozen resting state, not the animated source. */}
      <image
        href="/assets/v2-onboarding/ditto-glyph-static.svg"
        width="96"
        height="96"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      />
    </svg>
  )
}

export default DittoGlyph
