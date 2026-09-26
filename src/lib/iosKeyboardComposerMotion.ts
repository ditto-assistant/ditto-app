/** Keep both edges of the iOS composer on the keyboard's clock. Its bottom
 * padding changes when the home indicator is covered; switching that padding
 * immediately moves the top edge by 22pt even with a perfectly aligned bottom.
 */
export function animateIOSKeyboardComposer(
  footer: HTMLElement,
  heights: number[],
  origin: number,
  fromPadding: number,
  options: KeyframeAnimationOptions,
  startTime: number
) {
  const toPadding = parseFloat(getComputedStyle(footer).paddingBottom)
  let contentHeight = footer.getBoundingClientRect().height - toPadding
  const first = heights[0]
  const last = heights[heights.length - 1]
  const paddings = heights.map((height, index) => {
    const progress =
      first === last
        ? index / (heights.length - 1)
        : (height - first) / (last - first)
    return fromPadding + (toPadding - fromPadding) * progress
  })
  const keyframes = () =>
    heights.map((height, index) => ({
      // Use pixels: percentage transforms depend on a box whose padding is
      // changing on WebKit's separate layout/compositor pipelines.
      transform: `translate3d(0,${height - origin - contentHeight - paddings[index]}px,0)`,
    }))
  const padding = footer.animate(
    paddings.map((value) => ({ paddingBottom: `${value}px` })),
    options
  )
  const moving = footer.animate(keyframes(), options)
  padding.startTime = startTime
  moving.startTime = startTime
  return {
    moving,
    resize() {
      // Typing or opening composer controls can change the content's height
      // during keyboard motion. Retarget without restarting the native clock.
      const next =
        footer.getBoundingClientRect().height -
        parseFloat(getComputedStyle(footer).paddingBottom)
      if (Math.abs(next - contentHeight) <= 0.5) return
      contentHeight = next
      ;(moving.effect as KeyframeEffect).setKeyframes(keyframes())
    },
    cancel() {
      padding.cancel()
    },
  }
}
