/**
 * Formal TLA-ts spec for `src/lib/chat/scrollController.ts`.
 *
 * Imports the real column-reverse geometry helpers and `planPendingMessageSlide`
 * directly from `./scrollController.ts`, and models `createChatScrollController`
 * across `onScroll` / `ResizeObserver` interleavings, mobile keyboard shrink
 * bursts, post-send lift (`liftLatest` / `holdLift` / `endLift`), shrink-clamp
 * anchor recovery, and `restore()` RAF cancellation to verify:
 *   - `scrollTop` always stays within `[-maxScroll, 0]`
 *   - Mobile keyboard viewport shrinks never trigger a `"lift"` write away
 *     from the bottom even when `scroll` fires before `ResizeObserver`
 *   - `liftLatest()` cancels any in-flight `restore()` RAF so a stale restore
 *     cannot overwrite the lifted turn's scroll position
 *   - `dispose()` ends lift and stops all future writes
 *   - Pre-clamp anchors survive a `scroll`-before-`ResizeObserver` shrink clamp
 *   - `planPendingMessageSlide` obeys local vs remote send focus rules
 */

import { FormalRafQueue, FormalTimers } from "../../tla/env/timers.ts"
import {
  AT_LATEST_TOLERANCE_PX,
  clampColumnReverseScrollTop,
  columnReverseMaxScroll,
  isColumnReverseShrinkClamp,
  LIFT_TOP_INSET_PX,
  planPendingMessageSlide,
  shiftColumnReverseScrollTop,
} from "./scrollController.ts"

const KEYBOARD_SHRINK_MIN_PX = 80
const KEYBOARD_SHRINK_BURST_TICKS = 2
const RESTORE_FRAME_BUDGET = 2

const timers = new FormalTimers(3, 1)
const rafs = new FormalRafQueue(4)

let clientHeight = 600
let scrollHeight = 2000
let scrollTop = 0
let lastClientHeight = 600
let viewportShrankSinceResizeObserver = false
let lastScrollHeight = 2000
let lastMaxScroll = columnReverseMaxScroll(scrollHeight, clientHeight)
let pinnedToLatest = true

let lifted = false
let liftTurnHeight = 560
let cumulativeKeyboardShrinkPx = 0
let lastShrinkAt = -10
let mobileViewport = true

let hasAnchor = false
let anchorFromContentTop = 600
let anchorRowTopAtSave = 0
let pendingResizeObserver = false
let pendingShrinkEvent = false

let restoreRun = 0
let restoreFrames = 0
let disposed = false

let liftWroteDuringViewportShrink = false
let staleRestoreWroteWhileLifted = false
let wroteAfterDispose = false
let shrinkClampDroppedAnchor = false
let steps = 0

const MAX_STEPS = 4

function isAtLatest(): boolean {
  const maxScroll = columnReverseMaxScroll(scrollHeight, clientHeight)
  const fromLatest = Math.min(maxScroll, Math.max(0, -scrollTop))
  return fromLatest <= AT_LATEST_TOLERANCE_PX
}

function syncPinnedToLatest(): void {
  pinnedToLatest = isAtLatest()
}

function syncGeometry(): void {
  lastScrollHeight = scrollHeight
  lastMaxScroll = columnReverseMaxScroll(lastScrollHeight, clientHeight)
}

function write(top: number, reason: string, fromResizeObserver = false): void {
  if (disposed) {
    wroteAfterDispose = true
    return
  }
  const clamped = clampColumnReverseScrollTop(
    top,
    columnReverseMaxScroll(scrollHeight, clientHeight)
  )
  scrollTop = clamped
  if (reason === "lift" && fromResizeObserver && pendingShrinkEvent) {
    liftWroteDuringViewportShrink = true
  }
  syncGeometry()
}

function endLift(): void {
  lifted = false
  cumulativeKeyboardShrinkPx = 0
  lastShrinkAt = -10
  viewportShrankSinceResizeObserver = false
}

function holdLift(contentShrank: boolean, fromResizeObserver = false): void {
  if (!lifted) return
  // Turn bottom is at `clientHeight - scrollTop`; top is `bottom - liftTurnHeight`.
  const rowTop = clientHeight - scrollTop - liftTurnHeight
  const drift = LIFT_TOP_INSET_PX - rowTop
  if (drift > 0.5 || (contentShrank && drift < -0.5 && scrollTop < 0)) {
    const target = shiftColumnReverseScrollTop(
      scrollTop,
      -drift,
      columnReverseMaxScroll(scrollHeight, clientHeight)
    )
    if (Math.abs(target - scrollTop) > 0.5) {
      write(target, "lift", fromResizeObserver)
      syncPinnedToLatest()
    }
  }
}

function currentAnchorTopFromBottom(): number {
  const max = columnReverseMaxScroll(scrollHeight, clientHeight)
  const fromOldest = max - Math.min(max, Math.max(0, -scrollTop))
  const top = anchorFromContentTop - fromOldest
  return clientHeight - top
}

function rememberScrollAnchor(): void {
  if (isAtLatest()) {
    hasAnchor = false
    return
  }
  hasAnchor = true
  anchorRowTopAtSave = currentAnchorTopFromBottom()
}

function handleViewportResize(): boolean {
  const nextHeight = clientHeight
  const shrinkPx =
    lastClientHeight > 0 && nextHeight > 0 ? lastClientHeight - nextHeight : 0
  lastClientHeight = nextHeight
  if (shrinkPx < 0) {
    cumulativeKeyboardShrinkPx = 0
    lastShrinkAt = -10
    viewportShrankSinceResizeObserver = false
  }
  if (shrinkPx > 0 && (pinnedToLatest || (lifted && mobileViewport))) {
    if (lifted && mobileViewport) {
      if (
        lastShrinkAt >= 0 &&
        timers.clock - lastShrinkAt > KEYBOARD_SHRINK_BURST_TICKS
      ) {
        cumulativeKeyboardShrinkPx = 0
      }
      lastShrinkAt = timers.clock
      cumulativeKeyboardShrinkPx += shrinkPx
      if (cumulativeKeyboardShrinkPx >= KEYBOARD_SHRINK_MIN_PX) {
        endLift()
      }
    }
    if (!lifted) {
      hasAnchor = false
      if (scrollTop !== 0) write(0, "latest")
      pinnedToLatest = true
      return true
    }
    return false
  }
  syncPinnedToLatest()
  return false
}

function dispatchOnScroll(): void {
  if (disposed) return
  if (
    lastClientHeight > 0 &&
    clientHeight > 0 &&
    clientHeight < lastClientHeight
  ) {
    if (handleViewportResize()) {
      return
    }
    viewportShrankSinceResizeObserver = true
  }
  const nextMaxScroll = columnReverseMaxScroll(scrollHeight, clientHeight)
  if (isColumnReverseShrinkClamp(lastMaxScroll, nextMaxScroll, scrollTop)) {
    return
  }
  const previousScrollHeight = lastScrollHeight
  syncPinnedToLatest()
  syncGeometry()
  if (lifted && scrollHeight < previousScrollHeight) {
    lastScrollHeight = previousScrollHeight
  }
  rememberScrollAnchor()
}

export function userScrollUp(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  endLift()
  scrollTop = clampColumnReverseScrollTop(
    -800,
    columnReverseMaxScroll(scrollHeight, clientHeight)
  )
  dispatchOnScroll()
}

export function liftLatestAction(): void {
  if (steps >= MAX_STEPS || disposed || lifted) return
  steps += 1
  // Mirrors fixed `src/lib/chat/scrollController.ts` liftLatest().
  restoreRun += 1
  lifted = true
  cumulativeKeyboardShrinkPx = 0
  lastShrinkAt = -10
  lastClientHeight = clientHeight
  viewportShrankSinceResizeObserver = false
  pendingShrinkEvent = false
  holdLift(false, false)
}

export function toLatestAction(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  restoreRun += 1
  endLift()
  hasAnchor = false
  pinnedToLatest = true
  if (scrollTop !== 0) write(0, "latest")
}

export function mobileKeyboardShrinkScrollFirst(): void {
  if (
    steps >= MAX_STEPS ||
    disposed ||
    clientHeight <= 400 ||
    clientHeight > lastClientHeight
  )
    return
  steps += 1
  // Sub-threshold animated keyboard frame (50px < 80px) where browser
  // dispatches `scroll` before `ResizeObserver`.
  clientHeight -= 50
  pendingShrinkEvent = lifted
  pendingResizeObserver = true
  dispatchOnScroll()
}

export function mobileKeyboardShrinkResizeOnly(): void {
  if (
    steps >= MAX_STEPS ||
    disposed ||
    clientHeight <= 400 ||
    clientHeight > lastClientHeight
  )
    return
  steps += 1
  clientHeight -= 50
  pendingShrinkEvent = lifted
  pendingResizeObserver = true
}

export function viewportGrowsBack(): void {
  if (steps >= MAX_STEPS || disposed || clientHeight >= 600) return
  steps += 1
  clientHeight = 600
  // Browser layout clamps native column-reverse scrollTop to [-maxScroll, 0]
  // whenever clientHeight grows.
  scrollTop = clampColumnReverseScrollTop(
    scrollTop,
    columnReverseMaxScroll(scrollHeight, clientHeight)
  )
  pendingShrinkEvent = false
  pendingResizeObserver = true
}

export function turnGrows(): void {
  if (steps >= MAX_STEPS || disposed || liftTurnHeight >= 900) return
  steps += 1
  liftTurnHeight += 200
  scrollHeight += 200
  pendingShrinkEvent = false
  pendingResizeObserver = true
}

export function shrinkClampScrollThenResize(): void {
  const nextMax = columnReverseMaxScroll(1200, clientHeight)
  if (
    steps >= MAX_STEPS ||
    disposed ||
    lifted ||
    scrollTop >= -400 ||
    scrollHeight <= 1200 ||
    nextMax >= lastMaxScroll
  )
    return
  steps += 1
  const hadPreAnchor = hasAnchor
  const prevSaved = anchorRowTopAtSave
  scrollHeight = 1200
  scrollTop = -nextMax
  dispatchOnScroll()
  if (
    hadPreAnchor &&
    scrollTop < 0 &&
    (!hasAnchor || anchorRowTopAtSave !== prevSaved)
  ) {
    shrinkClampDroppedAnchor = true
  }
  pendingResizeObserver = true
}

export function runResizeObserver(): void {
  if (!pendingResizeObserver) return
  pendingResizeObserver = false
  if (disposed) {
    pendingShrinkEvent = false
    return
  }
  const viewportShrank =
    viewportShrankSinceResizeObserver ||
    (lastClientHeight > 0 &&
      clientHeight > 0 &&
      clientHeight < lastClientHeight)
  viewportShrankSinceResizeObserver = false
  const contentShrank = scrollHeight < lastScrollHeight
  if (!handleViewportResize()) {
    if (lifted) {
      if (!viewportShrank) holdLift(contentShrank, true)
    } else {
      const shrinkClamped = isColumnReverseShrinkClamp(
        lastMaxScroll,
        columnReverseMaxScroll(scrollHeight, clientHeight),
        scrollTop
      )
      if (shrinkClamped && hasAnchor) {
        const drift = anchorRowTopAtSave - currentAnchorTopFromBottom()
        const target = shiftColumnReverseScrollTop(
          scrollTop,
          drift,
          columnReverseMaxScroll(scrollHeight, clientHeight)
        )
        if (Math.abs(target - scrollTop) > 0.5) {
          write(target, "anchor-fallback")
        }
        rememberScrollAnchor()
      }
    }
    syncPinnedToLatest()
  }
  pendingShrinkEvent = false
  syncGeometry()
}

export function startRestore(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  endLift()
  restoreRun += 1
  restoreFrames = 0
  rafs.request("restore", restoreRun)
}

export function runRestoreRaf(): void {
  const entry = rafs.fireNext("restore")
  if (!entry) return
  if (disposed || entry.token !== restoreRun) return
  restoreFrames += 1
  if (restoreFrames >= RESTORE_FRAME_BUDGET) {
    if (lifted) {
      staleRestoreWroteWhileLifted = true
    }
    write(-300, "restore")
    syncPinnedToLatest()
    return
  }
  rafs.request("restore", restoreRun)
}

export function tickClock(): void {
  if (steps >= MAX_STEPS) return
  if (!timers.tick()) return
  steps += 1
}

export function disposeController(): void {
  if (disposed) return
  disposed = true
  restoreRun += 1
  endLift()
  pendingResizeObserver = false
  pendingShrinkEvent = false
}

export function invScrollTopClamped(): boolean {
  const max = columnReverseMaxScroll(scrollHeight, clientHeight)
  return scrollTop <= 0 && scrollTop >= -max
}

export function invNoLiftWriteDuringViewportShrink(): boolean {
  return !liftWroteDuringViewportShrink
}

export function invLiftLatestCancelsPendingRestore(): boolean {
  return !staleRestoreWroteWhileLifted
}

export function invNoWritesAfterDispose(): boolean {
  return !wroteAfterDispose && (!disposed || !lifted)
}

export function invShrinkClampPreservesPreAnchor(): boolean {
  return !shrinkClampDroppedAnchor
}

export function invPlanPendingMessageSlideSound(): boolean {
  const localFocused = planPendingMessageSlide({
    pendingId: "remote-1",
    localSend: true,
    composerFocused: true,
  })
  const remoteFocused = planPendingMessageSlide({
    pendingId: "remote-1",
    composerFocused: true,
  })
  const remoteBlurred = planPendingMessageSlide({
    pendingId: "remote-1",
    composerFocused: false,
  })
  return (
    !localFocused.isRemote &&
    localFocused.slide &&
    remoteFocused.isRemote &&
    !remoteFocused.slide &&
    remoteBlurred.isRemote &&
    remoteBlurred.slide
  )
}
