/** Small FLIP enhancement. Stable data keys preserve continuity when a list is
 * sorted/filtered; no animation writes layout, focus, or scroll state. */
export function createV2ListMotion(
  container: () => HTMLElement | undefined | null,
  selector = "[data-layout-key]"
): () => void {
  const root = container()
  if (!root || typeof MutationObserver === "undefined") return () => {}
  let frame = 0
  let positions = new Map<string, { x: number; y: number }>()
  const animations = new Map<HTMLElement, Animation>()
  const reduced = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.interfaceMotion === "reduced" ||
    document.documentElement.dataset.interfaceInput === "keyboard"
  const measure = (animate: boolean) => {
    const next = new Map<string, { x: number; y: number }>()
    const bounds = root.getBoundingClientRect()
    for (const item of root.querySelectorAll<HTMLElement>(selector)) {
      const key = item.dataset.layoutKey
      if (!key || !item.getClientRects().length) continue
      const before = positions.get(key)
      const transform = getComputedStyle(item).transform
      const offset =
        transform !== "none" ? new DOMMatrixReadOnly(transform) : null
      animations.get(item)?.cancel()
      const rect = item.getBoundingClientRect()
      const current = {
        x: rect.left - bounds.left + root.scrollLeft,
        y: rect.top - bounds.top + root.scrollTop,
      }
      next.set(key, current)
      if (
        !animate ||
        reduced() ||
        !before ||
        typeof item.animate !== "function"
      )
        continue
      const x = before.x + (offset?.m41 ?? 0) - current.x
      const y = before.y + (offset?.m42 ?? 0) - current.y
      if (Math.abs(x) + Math.abs(y) < 1 || Math.abs(y) > 800) continue
      const animation = item.animate(
        [
          { transform: `translate(${x}px, ${y}px)` },
          { transform: "translate(0, 0)" },
        ],
        { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" }
      )
      animations.set(item, animation)
      animation.onfinish = () => animations.delete(item)
    }
    for (const [item, animation] of animations)
      if (!root.contains(item)) {
        animation.cancel()
        animations.delete(item)
      }
    positions = next
  }
  measure(false)
  const observer = new MutationObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => measure(true))
  })
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "data-layout-key"],
  })
  let width = root.clientWidth
  const resize =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (root.clientWidth !== width) {
            width = root.clientWidth
            measure(false)
          }
        })
  resize?.observe(root)
  return () => {
    observer.disconnect()
    resize?.disconnect()
    cancelAnimationFrame(frame)
    for (const animation of animations.values()) animation.cancel()
    animations.clear()
  }
}
