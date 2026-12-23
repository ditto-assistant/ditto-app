export interface SlotRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/**
 * Resolves which grid slot index a pointer coordinate targets.
 *
 * Returns `-1` when no slot has measurable non-zero geometry (e.g. unmocked
 * jsdom), allowing callers to fall back to DOM hit-testing.
 */
export function findDropSlotIndex(
  rects: readonly SlotRect[],
  clientX: number,
  clientY: number,
  fallbackIndex: number,
  padding = 28
): number {
  if (rects.length === 0) return fallbackIndex

  let hasGeometry = false
  let minLeft = Number.POSITIVE_INFINITY
  let minTop = Number.POSITIVE_INFINITY
  let maxRight = Number.NEGATIVE_INFINITY
  let maxBottom = Number.NEGATIVE_INFINITY

  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]
    if (rect.right > rect.left && rect.bottom > rect.top) {
      hasGeometry = true
      if (rect.left < minLeft) minLeft = rect.left
      if (rect.top < minTop) minTop = rect.top
      if (rect.right > maxRight) maxRight = rect.right
      if (rect.bottom > maxBottom) maxBottom = rect.bottom
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return i
      }
    }
  }

  if (!hasGeometry) return -1

  if (
    clientX < minLeft - padding ||
    clientX > maxRight + padding ||
    clientY < minTop - padding ||
    clientY > maxBottom + padding
  ) {
    return fallbackIndex
  }

  let bestIndex = fallbackIndex
  let bestDistanceSq = Number.POSITIVE_INFINITY
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]
    if (rect.right <= rect.left || rect.bottom <= rect.top) continue
    const cx = (rect.left + rect.right) / 2
    const cy = (rect.top + rect.bottom) / 2
    const dx = clientX - cx
    const dy = clientY - cy
    const distSq = dx * dx + dy * dy
    if (distSq < bestDistanceSq) {
      bestDistanceSq = distSq
      bestIndex = i
    }
  }
  return bestIndex
}

/**
 * Produces the live-reordered visual list while dragging a tile to `dropIndex`.
 */
export function previewReorderedEntries<T extends { key: string }>(
  entries: readonly T[],
  draggingKey: string | null,
  dropIndex: number | null
): T[] {
  if (!draggingKey || dropIndex === null || entries.length <= 1) {
    return [...entries]
  }
  const fromIndex = entries.findIndex((entry) => entry.key === draggingKey)
  if (fromIndex === -1) return [...entries]
  const clamped = Math.max(0, Math.min(entries.length - 1, dropIndex))
  if (fromIndex === clamped) return [...entries]
  const next = [...entries]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(clamped, 0, moved)
  return next
}
