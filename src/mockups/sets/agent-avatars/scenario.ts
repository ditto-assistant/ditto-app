import { createSignal } from "solid-js"
import { createTimeline } from "../../timeline"

export type FaceState = "idle" | "listening" | "thinking" | "speaking"

// One expression study shared by all ten families. It never sends a turn.
export function createScenario() {
  const [state, setState] = createSignal<FaceState>("idle")
  const timeline = createTimeline({
    reset: () => setState("idle"),
    steps: [
      { at: 1300, run: () => setState("listening") },
      { at: 2900, run: () => setState("thinking") },
      { at: 4500, run: () => setState("speaking") },
      { at: 6500, run: () => setState("idle") },
    ],
  })
  return { state, setState, timeline }
}
