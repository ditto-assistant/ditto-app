import { createEffect } from "solid-js"
import paperDittoSvg from "@/assets/paperditto-live.svg?raw"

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
}

const STATE_CLASSES = [
  "is-loading",
  "is-intrigued",
  "is-talking",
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
      return "is-talking"
    case "resume_unavailable":
      return "is-surprised"
    default:
      return null
  }
}

/**
 * The supplied Paper Ditto state rig, driven by Live Mode rather than a
 * generic audio pulse. State changes move the brows/eyes, and assistant speech
 * uses the asset's authored viseme track without rebuilding the SVG.
 */
export default function LiveModeFace(props: LiveModeFaceProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let host: HTMLDivElement | undefined
  const root = (): SVGSVGElement | null =>
    host?.querySelector<SVGSVGElement>(":scope > svg.paperditto") ?? null

  createEffect(() => {
    const svg = root()
    if (!svg) return

    svg.classList.remove(...STATE_CLASSES)
    const stateClass = liveModeFaceClass(props.state)
    if (stateClass) svg.classList.add(stateClass)
  })

  return (
    <div
      ref={host}
      data-testid="live-mode-face"
      class="size-[min(64vw,20rem)] shrink-0 [&>svg]:block [&>svg]:size-full"
      aria-hidden="true"
      innerHTML={paperDittoSvg}
    />
  )
}
