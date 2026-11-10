import { type Accessor, createEffect, createSignal, onSettled } from "solid-js"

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

/**
 * Makes a `ref` that registers the element for its owner's lifetime. Call it
 * in the component body and pass the result: `ref={dockObstacleRef}`. Passing
 * the factory itself (`ref={liveDockObstacleRef}`) registers nothing, and the
 * orb then covers the composer's Send button (FB-3); the `never` parameter
 * turns that mistake into a type error.
 */
export function liveDockObstacleRef(
  _notAnElement?: never
): (el: HTMLElement) => void {
  let element: HTMLElement | undefined
  onSettled(() => {
    if (element) return registerLiveDockObstacle(element)
  })
  return (el) => {
    element = el
  }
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
 * reaches into the bottom band. Returns 0 when nothing is in the way, and
 * never more than keeps the whole dock (`dockHeight` tall) on screen with
 * LIVE_DOCK_GAP above it: an obstacle that reaches the top cannot push the
 * controls out of the viewport.
 */
export function liveDockLift(
  rects: readonly DockRect[],
  viewport: { width: number; height: number },
  dockLeft: number,
  bandHeight: number,
  dockHeight: number
): number {
  let lift = 0
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue
    const overlapsColumn = rect.right > dockLeft && rect.left < viewport.width
    const inBottomBand = rect.bottom > viewport.height - bandHeight
    if (!overlapsColumn || !inBottomBand) continue
    lift = Math.max(lift, viewport.height - rect.top + LIVE_DOCK_GAP)
  }
  const maxLift = viewport.height - dockHeight - LIVE_DOCK_GAP
  return Math.max(0, Math.round(Math.min(lift, maxLift)))
}

/**
 * How many composers currently carry their own live-mode button. Surfaces
 * without one (Files, Memories, Settings, connector chats) show the button in
 * the header instead, so there is exactly one way in per screen.
 */
const [composerLiveEntries, setComposerLiveEntries] = createSignal(0)

/** Floating windows (the remote browser) that cover the composer while open. */
const [composerOccluders, setComposerOccluders] = createSignal(0)

/** True when a composer's live button is mounted and not covered. */
export const hasComposerLiveEntry: Accessor<boolean> = () =>
  composerLiveEntries() > 0 && composerOccluders() === 0

/**
 * Mark the calling window as covering the composer while `covering()` holds,
 * so the header offers live mode instead of a button nobody can reach.
 */
export function registerComposerOccluder(covering: Accessor<boolean>): void {
  createEffect(covering, (active) => {
    if (!active) return
    setComposerOccluders((count) => count + 1)
    return () => {
      setComposerOccluders((count) => Math.max(0, count - 1))
    }
  })
}

/**
 * Count the calling composer's live button while `showing()` holds, not for
 * its owner's whole lifetime: a composer kept mounted behind another surface
 * (Settings, Files, Memories) must not hide the header's live button there.
 */
export function registerComposerLiveEntry(showing: Accessor<boolean>): void {
  createEffect(showing, (active) => {
    if (!active) return
    setComposerLiveEntries((count) => count + 1)
    return () => {
      setComposerLiveEntries((count) => Math.max(0, count - 1))
    }
  })
}
