import { type Accessor, createSignal, onCleanup } from "solid-js"

/**
 * Elements the live-mode dock (waveform button / orb) must never cover,
 * chiefly each surface's composer and its send button. Composers register
 * themselves so the dock measures a handful of known boxes instead of
 * observing the whole document.
 */
const [obstacles, setObstacles] = createSignal<ReadonlySet<HTMLElement>>(
  new Set()
)

export const liveDockObstacles: Accessor<ReadonlySet<HTMLElement>> = obstacles

export function registerLiveDockObstacle(el: HTMLElement): () => void {
  setObstacles((prev) => new Set(prev).add(el))
  return () =>
    setObstacles((prev) => {
      if (!prev.has(el)) return prev
      const next = new Set(prev)
      next.delete(el)
      return next
    })
}

/** A `ref` that registers the element for its owner's lifetime. */
export function liveDockObstacleRef(el: HTMLElement): void {
  onCleanup(registerLiveDockObstacle(el))
}

export interface DockRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/** Gap kept between the dock and anything it clears. */
export const LIVE_DOCK_GAP = 12

/**
 * How far above the viewport bottom the dock must sit so the column it
 * occupies (`dockLeft`..viewport right) stays clear of every obstacle that
 * reaches into the bottom band. Returns 0 when nothing is in the way.
 */
export function liveDockLift(
  rects: readonly DockRect[],
  viewport: { width: number; height: number },
  dockLeft: number,
  bandHeight: number
): number {
  let lift = 0
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue
    const overlapsColumn = rect.right > dockLeft && rect.left < viewport.width
    const inBottomBand = rect.bottom > viewport.height - bandHeight
    if (!overlapsColumn || !inBottomBand) continue
    lift = Math.max(lift, viewport.height - rect.top + LIVE_DOCK_GAP)
  }
  return Math.max(0, Math.round(lift))
}
