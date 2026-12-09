import { AT_LATEST_TOLERANCE_PX } from "@/lib/chat/scrollController"

/** Minimum scroll distance from latest before showing the pill when idle. */
export const JUMP_LATEST_SHOW_MIN_PX = 120

/** Minimum scroll distance from latest before showing the pill while streaming. */
export const JUMP_LATEST_STREAMING_SHOW_MIN_PX = 160

/** Viewport share used to scale the show threshold on taller screens when idle. */
const IDLE_VIEWPORT_RATIO = 0.2

/** Viewport share used to scale the show threshold while streaming. */
const STREAMING_VIEWPORT_RATIO = 0.25

export interface JumpLatestVisibilityInput {
  currentlyVisible: boolean
  fromLatest: number
  maxScroll: number
  clientHeight: number
  isStreaming: boolean
}

export function jumpLatestShowThresholdPx(
  clientHeight: number,
  isStreaming: boolean
): number {
  const safeHeight =
    Number.isFinite(clientHeight) && clientHeight > 0 ? clientHeight : 0
  if (isStreaming) {
    return Math.max(
      JUMP_LATEST_STREAMING_SHOW_MIN_PX,
      Math.round(safeHeight * STREAMING_VIEWPORT_RATIO)
    )
  }
  return Math.max(
    JUMP_LATEST_SHOW_MIN_PX,
    Math.round(safeHeight * IDLE_VIEWPORT_RATIO)
  )
}

/**
 * Hysteresis rule for the Jump-to-latest pill.
 *
 * Reusing `AT_LATEST_TOLERANCE_PX` (24px) directly makes the pill appear after
 * a tiny offset and flicker in and out as streaming segments grow the feed.
 * Requiring a larger distance to appear and hiding only once back within the
 * live edge eliminates streaming flicker while keeping the control steady for
 * readers genuinely scrolled up in history.
 */
export function nextJumpToLatestVisible(
  input: JumpLatestVisibilityInput
): boolean {
  if (input.maxScroll <= 0 || input.fromLatest <= AT_LATEST_TOLERANCE_PX) {
    return false
  }
  if (input.currentlyVisible) {
    return true
  }
  const threshold = Math.min(
    jumpLatestShowThresholdPx(input.clientHeight, input.isStreaming),
    input.maxScroll
  )
  return input.fromLatest >= threshold
}
