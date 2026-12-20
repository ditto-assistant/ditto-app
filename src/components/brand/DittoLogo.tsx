import WordmarkOutline from "./WordmarkOutline"
import { createSignal, merge, omit, onCleanup, onSettled } from "solid-js"
import { cn } from "@/lib/cn"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export type DittoLogoSize = "sm" | "md" | "lg"
const HEIGHTS: Record<DittoLogoSize, number> = { sm: 24, md: 32, lg: 48 }

export interface DittoLogoProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  size?: DittoLogoSize
  label?: string
  /** Retained for call-site compatibility. The canonical wordmark is static. */
  wink?: boolean
}

/** Exact hybrid outlines remain visible until the matching editable font loads. */
const DittoLogo = (props: DittoLogoProps) => {
  const merged = merge({ size: "md" as DittoLogoSize, label: "Ditto" }, props)
  const local = merged
  const rest = omit(merged, "size", "wink", "label", "class")
  const [fontReady, setFontReady] = createSignal(false)
  let mounted = true
  onCleanup(() => {
    mounted = false
  })
  onSettled(() => {
    if (!document.fonts?.load) return
    void document.fonts
      .load('400 1000px "Ditto Brand Local"', "DITTO")
      .then((faces) => {
        if (
          mounted &&
          faces.length > 0 &&
          faces.every((face) => face.status === "loaded")
        )
          setFontReady(true)
      })
      .catch(() => {
        /* Keep the canonical vector when fonts are unavailable. */
      })
  })

  return (
    <svg
      viewBox="0 0 3077 732"
      width={(HEIGHTS[local.size] * 3077) / 732}
      height={HEIGHTS[local.size]}
      class={cn("ditto-wordmark", local.class)}
      fill="currentColor"
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : "true"}
      data-ditto-wordmark="hybrid"
      data-wordmark-renderer={fontReady() ? "font" : "outline"}
      {...rest}
    >
      <g style={{ display: fontReady() ? "none" : undefined }}>
        <WordmarkOutline />
      </g>
      <text
        x="0"
        y="718"
        fill="currentColor"
        style={{
          "font-family": '"Ditto Brand Local"',
          "font-size": "1000px",
          "font-weight": "400",
          "font-style": "normal",
          "font-synthesis": "none",
          "font-feature-settings": '"ss20" 1',
          "font-kerning": "normal",
          "letter-spacing": "0",
          visibility: fontReady() ? "visible" : "hidden",
        }}
        aria-hidden="true"
      >
        DITTO
      </text>
    </svg>
  )
}

export default DittoLogo
