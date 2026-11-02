import { createEffect } from "solid-js"
import paperDittoSvg from "@/assets/paperditto-live.svg?raw"

// Parsed once from the build-time-inlined asset. Cloning a parsed node keeps
// the runtime class rig (the effect below toggles classes on the live <svg>)
// without handing a markup string to `innerHTML` — a sink CodeQL flags even
// when, as here, the source is a static import that no user input can reach.
const paperDittoTemplate = /* @__PURE__ */ ((): SVGSVGElement | null => {
  if (typeof DOMParser === "undefined") return null
  const parsed = new DOMParser().parseFromString(paperDittoSvg, "image/svg+xml")
  return parsed.querySelector("svg")
})()

export type LiveModeFaceState =
  | "idle"
  | "connecting"
  | "reconnecting"
  | "listening"
  | "speaking"
  | "tool_calling"
  | "resume_unavailable"

interface LiveModeFaceProps {
  state: LiveModeFaceState
  amplitude: number
}

const STATE_CLASSES = [
  "is-loading",
  "is-intrigued",
  "is-talking",
  "is-speaking",
  "is-surprised",
] as const

export function liveModeFaceClass(state: LiveModeFaceState): string | null {
  switch (state) {
    case "connecting":
    case "reconnecting":
    case "tool_calling":
      return "is-loading"
    case "listening":
      return "is-intrigued"
    case "speaking":
      return "is-speaking"
    case "resume_unavailable":
      return "is-surprised"
    default:
      return null
  }
}

export interface LiveModeMouthShape {
  open: number
  wide: number
}

export function liveModeMouthShape(amplitude: number): LiveModeMouthShape {
  const clampedAmplitude = Math.max(0, Math.min(1, amplitude))
  const normalized = Math.max(
    0,
    Math.min(1, (clampedAmplitude - 0.015) / 0.165)
  )
  if (normalized === 0) return { open: 0, wide: 1 }

  return {
    open: Math.round((0.12 + Math.sqrt(normalized) * 0.88) * 1000) / 1000,
    wide: Math.round((0.72 + normalized * 0.28) * 1000) / 1000,
  }
}

/**
 * The supplied Paper Ditto state rig, driven by Live Mode rather than a
 * generic audio pulse. State changes move the brows/eyes, while assistant
 * output amplitude drives the mouth from the audio playback clock.
 */
export default function LiveModeFace(props: LiveModeFaceProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let host: HTMLDivElement | undefined
  const root = (): SVGSVGElement | null =>
    host?.querySelector<SVGSVGElement>(":scope > svg.paperditto") ?? null

  createEffect(
    () => [props.state, props.amplitude] as const,
    ([state, amplitude]) => {
      const svg = root()
      if (!svg) return

      svg.classList.remove(...STATE_CLASSES)
      const stateClass = liveModeFaceClass(state)
      if (stateClass) svg.classList.add(stateClass)

      if (state === "speaking") {
        const mouth = liveModeMouthShape(amplitude)
        svg.style.setProperty("--pd-mouth-open", String(mouth.open))
        svg.style.setProperty("--pd-mouth-wide", String(mouth.wide))
      } else {
        svg.style.removeProperty("--pd-mouth-open")
        svg.style.removeProperty("--pd-mouth-wide")
      }
    }
  )

  return (
    <div
      ref={(element) => {
        host = element
        if (paperDittoTemplate)
          host.replaceChildren(paperDittoTemplate.cloneNode(true))
      }}
      data-testid="live-mode-face"
      class="aspect-square h-[min(64vw,20rem)] w-auto max-h-full max-w-full shrink-0 [&>svg]:block [&>svg]:size-full"
      aria-hidden="true"
    />
  )
}
