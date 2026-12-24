/**
 * Formal TLA-ts spec for `src/lib/chat/jumpLatestVisibility.ts`.
 *
 * Models the Jump-to-latest pill hysteresis rule (`jumpLatestShowThresholdPx`
 * and `nextJumpToLatestVisible`) across viewport heights, streaming toggles,
 * and scroll positions:
 * - When `maxScroll <= 0` or `fromLatest <= AT_LATEST_TOLERANCE_PX` (24px),
 *   the pill is always hidden.
 * - Hysteresis: once visible, the pill stays visible as long as `maxScroll > 0`
 *   and `fromLatest > AT_LATEST_TOLERANCE_PX` (even if `fromLatest` drops below
 *   the show threshold or streaming toggles).
 * - While hidden, the pill only becomes visible when `fromLatest` reaches
 *   `min(jumpLatestShowThresholdPx(clientHeight, isStreaming), maxScroll)`.
 * - The streaming show threshold is always >= the idle show threshold for any
 *   viewport height.
 */

const AT_LATEST_TOLERANCE_PX = 24
const JUMP_LATEST_SHOW_MIN_PX = 120
const JUMP_LATEST_STREAMING_SHOW_MIN_PX = 160
const IDLE_VIEWPORT_RATIO = 0.2
const STREAMING_VIEWPORT_RATIO = 0.25

function jumpLatestShowThresholdPx(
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

function nextJumpToLatestVisible(
  currentlyVisible: boolean,
  fromLatest: number,
  maxScroll: number,
  clientHeight: number,
  isStreaming: boolean
): boolean {
  if (maxScroll <= 0 || fromLatest <= AT_LATEST_TOLERANCE_PX) {
    return false
  }
  if (currentlyVisible) {
    return true
  }
  const threshold = Math.min(
    jumpLatestShowThresholdPx(clientHeight, isStreaming),
    maxScroll
  )
  return fromLatest >= threshold
}

let visible = false
let fromLatest = 0
let maxScroll = 400
let clientHeight = 600
let isStreaming = false
let flickeredOffAboveTolerance = false
let showedBelowThreshold = false
let ops = 0
const MAX_OPS = 4

function applyTransition(): void {
  const prevVisible = visible
  const nextVisible = nextJumpToLatestVisible(
    prevVisible,
    fromLatest,
    maxScroll,
    clientHeight,
    isStreaming
  )
  if (
    prevVisible &&
    !nextVisible &&
    maxScroll > 0 &&
    fromLatest > AT_LATEST_TOLERANCE_PX
  ) {
    flickeredOffAboveTolerance = true
  }
  if (!prevVisible && nextVisible) {
    const threshold = Math.min(
      jumpLatestShowThresholdPx(clientHeight, isStreaming),
      maxScroll
    )
    if (
      fromLatest < threshold ||
      maxScroll <= 0 ||
      fromLatest <= AT_LATEST_TOLERANCE_PX
    ) {
      showedBelowThreshold = true
    }
  }
  visible = nextVisible
}

export function scrollToLatest(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  fromLatest = 0
  applyTransition()
}

export function scrollToToleranceEdge(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  fromLatest = AT_LATEST_TOLERANCE_PX
  applyTransition()
}

export function scrollToMidBand(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  fromLatest = 80
  applyTransition()
}

export function scrollToIdleThreshold(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  fromLatest = 140
  applyTransition()
}

export function scrollFarUp(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  fromLatest = 260
  applyTransition()
}

export function toggleStreaming(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  isStreaming = !isStreaming
  applyTransition()
}

export function resizeViewportShort(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  clientHeight = 500
  maxScroll = 100
  applyTransition()
}

export function resizeViewportTall(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  clientHeight = 1000
  maxScroll = 400
  applyTransition()
}

export function collapseScrollableRange(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  maxScroll = 0
  applyTransition()
}

export function invHiddenAtLatestOrEmpty(): boolean {
  if (maxScroll <= 0 || fromLatest <= AT_LATEST_TOLERANCE_PX) {
    return !visible
  }
  return true
}

export function invHysteresisNeverFlickersOff(): boolean {
  return !flickeredOffAboveTolerance
}

export function invNeverShowsBelowThreshold(): boolean {
  return !showedBelowThreshold
}

export function invStreamingThresholdGeIdle(): boolean {
  return (
    jumpLatestShowThresholdPx(clientHeight, true) >=
    jumpLatestShowThresholdPx(clientHeight, false)
  )
}
