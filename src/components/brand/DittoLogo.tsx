import { createSignal, merge, omit, onCleanup, onSettled } from "solid-js"
import { cn } from "@/lib/utils"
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
      <g
        data-wordmark="ditto-hybrid"
        fill="currentColor"
        fill-rule="evenodd"
        transform="translate(-87 718) scale(1 -1)"
        style={{ display: fontReady() ? "none" : undefined }}
        aria-hidden="true"
      >
        <path
          transform="translate(0 0)"
          d="M119 0Q91 0 91 28V672Q91 700 119 700H378Q455 700 517.5 674.5Q580 649 625.5 602.5Q671 556 695 492Q719 428 719 350Q719 273 695 208.5Q671 144 626 97.5Q581 51 518 25.5Q455 0 378 0ZM241 135H373Q418 135 454 150.5Q490 166 515.5 193.5Q541 221 554 261Q567 301 567 350Q567 399 554 438.5Q541 478 515.5 506Q490 534 454 549.5Q418 565 373 565H241Z"
        />
        <path
          transform="translate(716 0)"
          d="M99 0H397Q423 0 423 26V106Q423 132 397 132H339Q323 132 323 148V552Q323 568 339 568H397Q423 568 423 594V674Q423 700 397 700H99Q73 700 73 674V594Q73 568 99 568H157Q173 568 173 552V148Q173 132 157 132H99Q73 132 73 106V26Q73 0 99 0Z"
        />
        <path
          transform="translate(1176 0)"
          d="M272 0H362Q394 0 394 32V545Q394 565 414 565H565Q597 565 597 597V668Q597 700 565 700H65Q33 700 33 668V597Q33 565 65 565H219Q239 565 239 545V32Q239 0 272 0Z"
        />
        <path
          transform="translate(1798 0)"
          d="M272 0H362Q394 0 394 32V545Q394 565 414 565H565Q597 565 597 597V668Q597 700 565 700H65Q33 700 33 668V597Q33 565 65 565H219Q239 565 239 545V32Q239 0 272 0Z"
        />
        <path
          transform="translate(2403 0)"
          d="M402 -10Q324 -10 259.0 17.0Q194 44 145.5 92.5Q97 141 71.0 207.5Q45 274 45 352Q45 431 71.0 497.0Q97 563 145.5 611.5Q194 660 259.0 687.0Q324 714 401 714Q479 714 543.5 687.0Q608 660 656.5 611.0Q705 562 731.0 496.0Q757 430 757 352Q757 274 731.0 208.0Q705 142 656.5 93.0Q608 44 543.5 17.0Q479 -10 402 -10ZM401 132Q446 132 483.0 148.5Q520 165 547.0 194.5Q574 224 589.5 264.0Q605 304 605 352Q605 400 589.5 440.0Q574 480 547.0 509.5Q520 539 483.0 555.5Q446 572 401 572Q357 572 320.0 555.5Q283 539 255.0 509.5Q227 480 212.5 440.0Q198 400 198 352Q198 304 212.5 264.0Q227 224 255.0 194.5Q283 165 320.0 148.5Q357 132 401 132Z"
        />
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
