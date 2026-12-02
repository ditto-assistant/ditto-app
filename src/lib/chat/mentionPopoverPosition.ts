export interface RectLike {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface MentionPopoverPositionInput {
  /** Offset parent / positioning container (.composer-message-box-row). */
  rowRect: RectLike
  /** Full composer shell container (.composer-form-body). */
  composerRect: RectLike
  /** Input element bounding rect, if mounted. */
  inputRect?: RectLike | null
  /** Active hint chips / trays that must never be overlapped. */
  hintRects?: readonly RectLike[]
  viewportWidth: number
  viewportHeight: number
  /** Top boundary below fixed shell headers. */
  safeTop?: number
  /** Minimum desired height before flipping below the composer. */
  minPreferredHeight?: number
  /** Maximum popover height in pixels. */
  maxPopoverHeight?: number
  /** Gap between the popover edge and the composer/hint boundary. */
  gap?: number
  /** Horizontal viewport padding. */
  viewportMargin?: number
}

export interface MentionPopoverPosition {
  placement: "above" | "below"
  /** Offset relative to `rowRect.left`. */
  leftPx: number
  /** Width of the popover in pixels. */
  widthPx: number
  /** Max height available without overlapping composer, hints, or viewport edges. */
  maxHeightPx: number
  /** Distance from `rowRect.bottom` upward when placed above. */
  bottomPx?: number
  /** Distance from `rowRect.top` downward when placed below. */
  topPx?: number
}

const DEFAULT_GAP = 8
const DEFAULT_MAX_HEIGHT = 320
const DEFAULT_MIN_PREFERRED_HEIGHT = 156
const DEFAULT_MIN_HEIGHT = 96
const DEFAULT_VIEWPORT_MARGIN = 12

export function computeMentionPopoverPosition(
  input: MentionPopoverPositionInput
): MentionPopoverPosition {
  const gap = input.gap ?? DEFAULT_GAP
  const maxHeight = input.maxPopoverHeight ?? DEFAULT_MAX_HEIGHT
  const minPreferred = input.minPreferredHeight ?? DEFAULT_MIN_PREFERRED_HEIGHT
  const margin = input.viewportMargin ?? DEFAULT_VIEWPORT_MARGIN
  const safeTop = Math.max(margin, input.safeTop ?? margin)

  const anchorRects: RectLike[] = [input.rowRect, input.composerRect]
  if (input.inputRect && input.inputRect.height > 0) {
    anchorRects.push(input.inputRect)
  }
  for (const hint of input.hintRects ?? []) {
    if (hint.width > 0 && hint.height > 0) anchorRects.push(hint)
  }

  const protectedTop = Math.min(...anchorRects.map((rect) => rect.top))
  const protectedBottom = Math.max(...anchorRects.map((rect) => rect.bottom))

  const availableAbove = Math.floor(protectedTop - gap - safeTop)
  const availableBelow = Math.floor(
    input.viewportHeight - margin - (protectedBottom + gap)
  )

  const placeAbove =
    availableAbove >= minPreferred || availableAbove >= availableBelow

  const maxAllowedWidth = Math.max(200, input.viewportWidth - margin * 2)
  const desiredWidth = Math.min(
    maxAllowedWidth,
    Math.max(input.composerRect.width, input.rowRect.width, 240)
  )
  const desiredLeftViewport = Math.min(
    Math.max(margin, input.composerRect.left),
    Math.max(margin, input.viewportWidth - margin - desiredWidth)
  )
  const leftPx = Math.round(desiredLeftViewport - input.rowRect.left)
  const widthPx = Math.round(desiredWidth)

  if (placeAbove) {
    const clampedHeight = Math.max(
      DEFAULT_MIN_HEIGHT,
      Math.min(maxHeight, availableAbove)
    )
    const bottomPx = Math.ceil(input.rowRect.bottom - (protectedTop - gap))
    return {
      placement: "above",
      leftPx,
      widthPx,
      maxHeightPx: clampedHeight,
      bottomPx,
    }
  }

  const clampedHeight = Math.max(
    DEFAULT_MIN_HEIGHT,
    Math.min(maxHeight, availableBelow)
  )
  const topPx = Math.ceil(protectedBottom + gap - input.rowRect.top)
  return {
    placement: "below",
    leftPx,
    widthPx,
    maxHeightPx: clampedHeight,
    topPx,
  }
}
