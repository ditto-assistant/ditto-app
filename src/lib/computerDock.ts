import { createSignal } from "solid-js"

/**
 * Where the live computer sits. It never floats over the chat: it docks beside
 * it, stacks above it, or, where there is no room for both, takes the screen.
 */
export type ComputerPlacement =
  | { kind: "side"; width: number }
  | { kind: "top"; height: number }
  | { kind: "full" }

/** The room the shell gives up while the computer is docked. */
export type ComputerDock =
  | { side: "right"; size: number }
  | { side: "top"; size: number }

export const COMPUTER_STRIP_HEIGHT = 64
export const COMPUTER_GAP = 8
export const COMPUTER_DOCK_MIN_WIDTH = 420
const CHAT_MIN_WIDTH = 400
/** Narrower than this, a side-by-side view squeezes both; stack instead. */
const SIDE_MIN_STAGE_WIDTH = 900
const CHAT_MIN_HEIGHT = 320
const STACK_MIN_WIDTH = 640
const STACK_MIN_HEIGHT = 280
/** Title bar plus control bar, above and below the picture. */
const CHROME_HEIGHT = 104

const WIDTH_KEY = "ditto.computerDockWidth"

export function clampComputerDockWidth(
  width: number,
  stageWidth: number
): number {
  const max = Math.max(COMPUTER_DOCK_MIN_WIDTH, stageWidth - CHAT_MIN_WIDTH)
  return Math.round(Math.min(max, Math.max(COMPUTER_DOCK_MIN_WIDTH, width)))
}

export function placeComputer(
  stage: { width: number; height: number },
  preferredWidth?: number
): ComputerPlacement {
  if (stage.width >= SIDE_MIN_STAGE_WIDTH) {
    return {
      kind: "side",
      width: clampComputerDockWidth(
        preferredWidth ?? stage.width * 0.56,
        stage.width
      ),
    }
  }
  const room = stage.height - CHAT_MIN_HEIGHT - COMPUTER_GAP
  if (stage.width >= STACK_MIN_WIDTH && room >= STACK_MIN_HEIGHT) {
    const natural = (stage.width * 10) / 16 + CHROME_HEIGHT
    return { kind: "top", height: Math.round(Math.min(natural, room)) }
  }
  return { kind: "full" }
}

function loadWidth(): number | undefined {
  try {
    const width = Number(window.localStorage.getItem(WIDTH_KEY))
    return width >= COMPUTER_DOCK_MIN_WIDTH ? width : undefined
  } catch {
    // Storage can be blocked; the default width still works.
    return undefined
  }
}

const [computerDock, setComputerDock] = createSignal<ComputerDock | undefined>(
  undefined,
  { equals: (a, b) => a?.side === b?.side && a?.size === b?.size }
)
const [computerDockWidth, setComputerDockWidth] = createSignal(loadWidth())

export function persistComputerDockWidth(width: number): void {
  try {
    window.localStorage.setItem(WIDTH_KEY, String(width))
  } catch {
    // The chosen width still holds until the app reloads.
  }
}

export {
  computerDock,
  computerDockWidth,
  setComputerDock,
  setComputerDockWidth,
}
