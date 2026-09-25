export const IOS_VIEWPORT_TRANSITION_MS = 180

/** WKWebView can publish a whole keyboard resize in one event. Interpolate
 * that jump, but follow interactive/native incremental geometry directly.
 * Duplicate focus/scroll notifications must not interrupt an ongoing resize.
 */
export function iosViewportTransitionDuration(input: {
  height: number
  width: number
  previousHeight: number
  previousWidth: number
  elapsedSinceResize: number
  interacting: boolean
  reducedMotion: boolean
}): number | null {
  const delta = Math.abs(input.height - input.previousHeight)
  const widthChanged = input.width !== input.previousWidth
  if (input.interacting || input.reducedMotion) return 0
  if (!delta && !widthChanged) return null
  if (widthChanged || delta <= 150 || input.elapsedSinceResize < 100) return 0
  return IOS_VIEWPORT_TRANSITION_MS
}
