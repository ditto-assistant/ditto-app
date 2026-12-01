export interface RectLike {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface MentionPopoverPositionInput {
  /** Containing block rect (`.composer-message-box-row`). */
  rowRect: RectLike
  /** Outer composer card rect (`.composer-form-body`), or `rowRect` if absent. */
  composerRect: RectLike
  /** Textarea/input rect itself, if present. */
  inputRect?: RectLike | null
  /** Visible hint chip / attachment / banner rects the popover must never cover. */
  hintRects?: readonly RectLike[]
  viewportWidth: number
  viewportHeight: number
  safeTop?: number
  safeBottom?: number
  desiredMaxHeight?: number
  gap?: number
}

export interface MentionPopoverPosition {
  placement: "above" | "below"
  /** CSS `bottom` in px relative to `rowRect` when `placement === "above"`. */
  bottomPx?: number
  /** CSS `top` in px relative to `rowRect` when `placement === "below"`. */
  topPx?: number
  /** CSS `left` in px relative to `rowRect.left`. */
  leftPx: number
  /** CSS `width` in px, aligned to the composer card and clamped to the viewport. */
  widthPx: number
  /** CSS `max-height` in px, clamped to available space. */
  maxHeightPx: number
  /** Resulting popover viewport rect (at `maxHeightPx`) for verification. */
  popoverRect: RectLike
}

const DEFAULT_SAFE_TOP = 8
const DEFAULT_SAFE_BOTTOM = 8
const DEFAULT_DESIRED_MAX_HEIGHT = 320
const DEFAULT_GAP = 8
const MIN_PREFERRED_ABOVE_HEIGHT = 160
const MIN_POPOVER_HEIGHT = 96
const VIEWPORT_HORIZONTAL_GUTTER = 8

const hasGeometry = (rect: RectLike | null | undefined): rect is RectLike =>
  !!rect && (rect.width > 0 || rect.height > 0)

/** True when two viewport rectangles intersect with positive area. */
export function rectsOverlap(a: RectLike, b: RectLike): boolean {
  return (
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  )
}

/**
 * Computes non-overlapping placement for the composer `@` / `/` mention popover.
 *
 * Anchors outside the combined exclusion zone of the composer card, text input,
 * and any visible hint chips (e.g. Tab/Esc suggestion chips, attachment trays,
 * or file mention bars) so the popover never covers the input text or hints.
 * Opens above by default and flips below when vertical room above is too tight.
 */
export function computeMentionPopoverPosition(
  input: MentionPopoverPositionInput
): MentionPopoverPosition {
  const {
    rowRect,
    composerRect,
    inputRect,
    hintRects = [],
    viewportWidth,
    viewportHeight,
    safeTop = DEFAULT_SAFE_TOP,
    safeBottom = DEFAULT_SAFE_BOTTOM,
    desiredMaxHeight = DEFAULT_DESIRED_MAX_HEIGHT,
    gap = DEFAULT_GAP,
  } = input

  const protectedRects: RectLike[] = [rowRect]
  if (hasGeometry(composerRect)) protectedRects.push(composerRect)
  if (hasGeometry(inputRect)) protectedRects.push(inputRect)
  for (const hint of hintRects) {
    if (hasGeometry(hint)) protectedRects.push(hint)
  }

  const protectedTop = Math.min(...protectedRects.map((rect) => rect.top))
  const protectedBottom = Math.max(...protectedRects.map((rect) => rect.bottom))

  const spaceAbove = Math.max(0, protectedTop - safeTop - gap)
  const spaceBelow = Math.max(
    0,
    viewportHeight - safeBottom - protectedBottom - gap
  )

  const placement: "above" | "below" =
    spaceAbove >= Math.min(MIN_PREFERRED_ABOVE_HEIGHT, desiredMaxHeight) ||
    spaceAbove >= spaceBelow
      ? "above"
      : "below"

  const availableSpace = placement === "above" ? spaceAbove : spaceBelow
  // Never exceed the actually available space when space is positive; only
  // enforce the readability floor when there is room for it.
  const maxHeightPx =
    availableSpace >= MIN_POPOVER_HEIGHT
      ? Math.min(desiredMaxHeight, Math.floor(availableSpace))
      : Math.max(0, Math.floor(availableSpace))

  const horizontalAnchor = hasGeometry(composerRect) ? composerRect : rowRect
  const maxViewportWidth = Math.max(
    0,
    viewportWidth - VIEWPORT_HORIZONTAL_GUTTER * 2
  )
  const widthPx = Math.round(
    Math.min(
      Math.max(horizontalAnchor.width, rowRect.width),
      maxViewportWidth > 0 ? maxViewportWidth : horizontalAnchor.width
    )
  )
  const maxLeft = Math.max(
    VIEWPORT_HORIZONTAL_GUTTER,
    viewportWidth - VIEWPORT_HORIZONTAL_GUTTER - widthPx
  )
  const targetViewportLeft = Math.min(
    Math.max(horizontalAnchor.left, VIEWPORT_HORIZONTAL_GUTTER),
    maxLeft
  )
  const leftPx = Math.round(targetViewportLeft - rowRect.left)

  if (placement === "above") {
    const popoverBottom = protectedTop - gap
    const popoverTop = popoverBottom - maxHeightPx
    const bottomPx = Math.round(rowRect.bottom - popoverBottom)
    return {
      placement,
      bottomPx,
      leftPx,
      widthPx,
      maxHeightPx,
      popoverRect: {
        top: popoverTop,
        bottom: popoverBottom,
        left: targetViewportLeft,
        right: targetViewportLeft + widthPx,
        width: widthPx,
        height: maxHeightPx,
      },
    }
  }

  const popoverTop = protectedBottom + gap
  const popoverBottom = popoverTop + maxHeightPx
  const topPx = Math.round(popoverTop - rowRect.top)
  return {
    placement,
    topPx,
    leftPx,
    widthPx,
    maxHeightPx,
    popoverRect: {
      top: popoverTop,
      bottom: popoverBottom,
      left: targetViewportLeft,
      right: targetViewportLeft + widthPx,
      width: widthPx,
      height: maxHeightPx,
    },
  }
}
