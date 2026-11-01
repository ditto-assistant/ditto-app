import { type Accessor, createSignal } from "solid-js"

/**
 * ScrollController — the ONE writer of a chat feed's scroll position.
 *
 * Spike A foundation (normal order + last-turn min-height):
 *
 * - Rows render in normal DOM and visual order inside `.messages-scroll-view`.
 * - The scroller is a size container (`container-type: size`). The latest
 *   turn, once this device sends into the feed, carries `data-turn-reserve`,
 *   which CSS turns into `min-height: calc(100cqh - <insets>)`. That reserves
 *   exactly one viewport below the prompt, so "scroll the prompt to the top"
 *   and "scroll to the bottom" are the same position while the answer is
 *   short, and the reservation recomputes by itself when the keyboard changes
 *   the scroller's height. No measured buffer, nothing to collapse.
 * - Growth above the reader is left to native `overflow-anchor`.
 * - "At the bottom" is decided by ONE IntersectionObserver on a sentinel at
 *   the end of the scroller, never by scroll arithmetic spread around.
 *
 * Every remaining programmatic write lives here: following the bottom while
 * pinned, landing on a thread, Jump to latest, lifting a sent prompt, restoring
 * a remembered position, the pagination hold (a fallback for engines without
 * scroll anchoring) and recovery from an unconsented reset to the top.
 * Nothing writes while the reader is mid-gesture.
 */

export const CHAT_FEED_SELECTOR = ".messages-scroll-view"
/** Where a lifted prompt's top sits below the top of the feed. */
export const TURN_TOP_INSET_PX = 12
/** How close to the bottom still counts as "at the bottom". */
const BOTTOM_SENTINEL_MARGIN_PX = 32
/** How close to the top counts as "at the top" (load older messages). */
const TOP_SENTINEL_MARGIN_PX = 150
/** A gesture is over once no input or scroll event arrived for this long. */
const GESTURE_IDLE_MS = 180
/** Upper bound for a smooth programmatic scroll before it is settled. */
const SMOOTH_SCROLL_MS = 650
/** Beyond this many viewports a smooth scroll is a long blur: jump instead. */
const SMOOTH_MAX_VIEWPORTS = 3
const ANCHOR_VISIBILITY_GUARD_PX = 4
const RESET_MIN_PREVIOUS_TOP_PX = 48

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "Spacebar",
])

export interface ChatScrollAnchor {
  messageId: string
  /** Row top relative to the scroller's top, in px. */
  offsetTop: number
}

export interface ChatScrollSnapshot {
  scrollTop: number
  atBottom: boolean
  anchor?: ChatScrollAnchor
}

export interface ChatScrollMetrics {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  maxScroll: number
  distanceFromBottom: number
  fractionFromTop: number
  wasAtBottom: boolean
  wasAtTop: boolean
  anchor?: ChatScrollAnchor
}

export interface ScrollController {
  readonly scroller: HTMLElement
  /** The bottom sentinel is in view (within a small margin). */
  atBottom: Accessor<boolean>
  /** The top sentinel is in view (within the load-older margin). */
  atTop: Accessor<boolean>
  /** There is more content than fits the viewport. */
  hasOverflow: Accessor<boolean>
  /** Opening or switching a thread: go to the newest message and stay. */
  landAtLatest: () => void
  /** The Jump-to-latest action. Resumes following. */
  jumpToLatest: () => void
  /** A local send: lift the latest turn's prompt to the top of the feed. */
  revealLatestTurn: () => void
  /** Bring this offset to the top of the feed (time-position bar). */
  scrollToOffset: (top: number) => void
  /** Where the reader is now, keyed to a visible message row. */
  capture: () => ChatScrollSnapshot | null
  /** Put the reader back on a captured row; holds it while rows settle. */
  restore: (snapshot: ChatScrollSnapshot) => boolean
  /**
   * Keep the row the reader sees where it is across the next content change
   * (loading older history). Native scroll anchoring normally does this and
   * the hold then writes nothing; it corrects only where anchoring is absent
   * (WebKit) or suppressed (scrollTop 0).
   */
  holdReadingPosition: () => void
  dispose: () => void
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const escapeAttributeValue = (value: string) =>
  typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(value)
    : value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')

const ROW_SELECTOR = ".message-pair[data-message-id]"

/** The visible row nearest the top of the viewport, with its offset. */
export const findVisibleMessageAnchor = (
  scroller: HTMLElement
): ChatScrollAnchor | undefined => {
  const box = scroller.getBoundingClientRect()
  const topBoundary = box.top + ANCHOR_VISIBILITY_GUARD_PX
  const bottomBoundary = box.bottom - ANCHOR_VISIBILITY_GUARD_PX
  let best: ChatScrollAnchor | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const row of scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
    const messageId = row.dataset.messageId
    if (!messageId) continue
    const rect = row.getBoundingClientRect()
    if (rect.bottom <= topBoundary || rect.top >= bottomBoundary) continue
    const distance = rect.top <= topBoundary ? 0 : rect.top - topBoundary
    if (distance < bestDistance) {
      bestDistance = distance
      best = { messageId, offsetTop: rect.top - box.top }
    }
  }
  return best
}

/** Read-only metrics, for probes and diagnostics. Never writes. */
export const readChatScrollMetrics = (
  scroller: HTMLElement
): ChatScrollMetrics => {
  const { scrollTop, scrollHeight, clientHeight } = scroller
  const maxScroll = Math.max(0, scrollHeight - clientHeight)
  const distanceFromBottom = maxScroll - scrollTop
  return {
    scrollTop,
    clientHeight,
    scrollHeight,
    maxScroll,
    distanceFromBottom,
    fractionFromTop: maxScroll > 0 ? scrollTop / maxScroll : 0,
    wasAtBottom: distanceFromBottom <= BOTTOM_SENTINEL_MARGIN_PX,
    wasAtTop: scrollTop <= 2,
    anchor: findVisibleMessageAnchor(scroller),
  }
}

/**
 * Whether a newly streaming turn slides its prompt into view. A `remote-*`
 * slot is another device's (or a background) stream unless this device's own
 * command send started it; only that foreign stream leaves a typing reader be.
 */
export const planPendingMessageSlide = (input: {
  pendingId: string
  localSend?: boolean
  composerFocused: boolean
}): { isRemote: boolean; slide: boolean } => {
  const isRemote = input.pendingId.startsWith("remote-") && !input.localSend
  return { isRemote, slide: !isRemote || !input.composerFocused }
}

export interface CreateScrollControllerOptions {
  scroller: HTMLElement
  bottomSentinel: HTMLElement
  topSentinel: HTMLElement
  prefersReducedMotion?: () => boolean
}

export function createScrollController(
  options: CreateScrollControllerOptions
): ScrollController {
  const { scroller, bottomSentinel, topSentinel } = options
  const reducedMotion = () => options.prefersReducedMotion?.() === true
  const [atBottom, setAtBottom] = createSignal(true)
  // Solid batches signal writes until the next flush; the controller's own
  // decisions read this plain mirror of the sentinel instead.
  let bottomVisible = true
  const [atTop, setAtTop] = createSignal(true)
  const [hasOverflow, setHasOverflow] = createSignal(false)

  // Intent to stay at the bottom. Set by IO on every sentinel change, and
  // explicitly by land/jump/reveal (true) or restore (false).
  let pinned = true
  let animatingUntil = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let touching = false
  let lastGestureAt = Number.NEGATIVE_INFINITY
  let lastScrollTop = scroller.scrollTop
  let hold: { anchor: ChatScrollAnchor; until: number } | null = null
  let revealFrame = 0
  let disposed = false

  const now = () => performance.now()
  const userScrolling = () =>
    touching || now() - lastGestureAt < GESTURE_IDLE_MS
  const animating = () => now() < animatingUntil
  const maxScroll = () =>
    Math.max(0, scroller.scrollHeight - scroller.clientHeight)

  const writeTop = (top: number) => {
    const target = clamp(Math.round(top), 0, maxScroll())
    if (Math.abs(scroller.scrollTop - target) >= 1) scroller.scrollTop = target
    lastScrollTop = scroller.scrollTop
  }
  const writeBottom = () => writeTop(maxScroll())

  const stopAnimation = () => {
    animatingUntil = 0
    clearTimeout(settleTimer)
    settleTimer = undefined
    cancelAnimationFrame(revealFrame)
  }

  /** Scroll to `top`, smoothly when that reads well; settle afterwards. */
  const animateTo = (top: number) => {
    stopAnimation()
    const target = clamp(top, 0, maxScroll())
    const distance = Math.abs(target - scroller.scrollTop)
    const smooth =
      !reducedMotion() &&
      distance > 1 &&
      distance <= scroller.clientHeight * SMOOTH_MAX_VIEWPORTS
    if (!smooth) {
      writeTop(target)
      return
    }
    animatingUntil = now() + SMOOTH_SCROLL_MS
    scroller.scrollTo({ top: target, behavior: "smooth" })
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      animatingUntil = 0
      if (disposed || userScrolling()) return
      // The smooth scroll may have been cut short by content changing under
      // it; land exactly. A pinned reader lands on the (possibly grown) end.
      if (pinned) writeBottom()
    }, SMOOTH_SCROLL_MS)
  }

  const applyHold = () => {
    if (!hold) return
    if (now() > hold.until || userScrolling()) {
      hold = null
      return
    }
    const row = scroller.querySelector<HTMLElement>(
      `.message-pair[data-message-id="${escapeAttributeValue(hold.anchor.messageId)}"]`
    )
    if (!row) return
    const offset =
      row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    const drift = offset - hold.anchor.offsetTop
    if (Math.abs(drift) > 1) writeTop(scroller.scrollTop + drift)
  }

  const onLayoutChange = () => {
    if (disposed) return
    setHasOverflow(scroller.scrollHeight > scroller.clientHeight + 1)
    if (hold) {
      applyHold()
      return
    }
    if (pinned && !userScrolling() && !animating()) writeBottom()
  }

  // RO delivers after layout and before IO in the same frame, so a pinned
  // reader is moved to the new bottom before the sentinel is re-evaluated:
  // growth never reads as "the reader left the bottom".
  // Test environments without the observers get a controller that never
  // follows growth (atBottom stays true); browsers all have both.
  const resizeObserver: ResizeObserver | null =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(onLayoutChange)
  resizeObserver?.observe(scroller)
  const observedChildren = new Set<Element>()
  const syncObservedChildren = () => {
    const current = new Set(Array.from(scroller.children))
    for (const child of observedChildren) {
      if (!current.has(child)) {
        resizeObserver?.unobserve(child)
        observedChildren.delete(child)
      }
    }
    for (const child of current) {
      if (child === bottomSentinel || child === topSentinel) continue
      if (observedChildren.has(child)) continue
      observedChildren.add(child)
      resizeObserver?.observe(child)
    }
  }
  syncObservedChildren()
  const childObserver = new MutationObserver(syncObservedChildren)
  childObserver.observe(scroller, { childList: true })

  const canIntersect = typeof IntersectionObserver !== "undefined"
  const bottomObserver = canIntersect
    ? new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1]
          if (!entry) return
          const visible = entry.isIntersecting
          bottomVisible = visible
          setAtBottom(visible)
          // During a programmatic scroll the sentinel passes in and out of view;
          // only arriving counts. The settle step re-reads it.
          if (animating()) {
            if (visible) pinned = true
            return
          }
          if (hold && !visible) return
          pinned = visible
        },
        {
          root: scroller,
          rootMargin: `0px 0px ${BOTTOM_SENTINEL_MARGIN_PX}px 0px`,
          threshold: 0,
        }
      )
    : null
  bottomObserver?.observe(bottomSentinel)

  const topObserver = canIntersect
    ? new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1]
          if (entry) setAtTop(entry.isIntersecting)
        },
        {
          root: scroller,
          rootMargin: `${TOP_SENTINEL_MARGIN_PX}px 0px 0px 0px`,
          threshold: 0,
        }
      )
    : null
  topObserver?.observe(topSentinel)

  // --- Reader intent ---------------------------------------------------
  const noteGesture = () => {
    lastGestureAt = now()
    if (animating()) stopAnimation()
    hold = null
  }
  const onTouchStart = () => {
    touching = true
  }
  const onTouchEnd = () => {
    touching = false
    lastGestureAt = now()
  }
  const onPointerDown = (event: PointerEvent) => {
    // The scrollbar: a press on the scroller itself, not on a row.
    if (event.target === scroller) noteGesture()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!SCROLL_KEYS.has(event.key)) return
    const target = event.target as HTMLElement | null
    const tag = target?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable)
      return
    if (
      target &&
      target !== document.body &&
      !scroller.contains(target) &&
      target !== document.documentElement
    )
      return
    noteGesture()
  }
  const onScroll = () => {
    const top = scroller.scrollTop
    // Momentum after the finger lifts keeps the gesture alive.
    if (touching || now() - lastGestureAt < GESTURE_IDLE_MS) {
      lastGestureAt = now()
      lastScrollTop = top
      return
    }
    // An unconsented reset to the top (a detached subtree re-inserted, an
    // engine restoring a stale offset) with no gesture and no programmatic
    // scroll of ours: put the reader back. This is the one guard left.
    if (
      top <= 1 &&
      lastScrollTop > RESET_MIN_PREVIOUS_TOP_PX &&
      !animating() &&
      !hold
    ) {
      if (pinned) writeBottom()
      else writeTop(lastScrollTop)
      return
    }
    lastScrollTop = top
  }

  scroller.addEventListener("wheel", noteGesture, { passive: true })
  scroller.addEventListener("touchstart", onTouchStart, { passive: true })
  scroller.addEventListener("touchmove", noteGesture, { passive: true })
  scroller.addEventListener("touchend", onTouchEnd, { passive: true })
  scroller.addEventListener("touchcancel", onTouchEnd, { passive: true })
  scroller.addEventListener("pointerdown", onPointerDown, { passive: true })
  scroller.addEventListener("scroll", onScroll, { passive: true })
  document.addEventListener("keydown", onKeyDown, { passive: true })
  // The simulator harness's stand-in for a real wheel/touch gesture.
  document.addEventListener("ditto:simulated-user-scroll", noteGesture)

  const capture = (): ChatScrollSnapshot | null => {
    if (!scroller.isConnected || scroller.clientHeight <= 0) return null
    return {
      scrollTop: scroller.scrollTop,
      atBottom: bottomVisible,
      anchor: findVisibleMessageAnchor(scroller),
    }
  }

  const controller: ScrollController = {
    scroller,
    atBottom,
    atTop,
    hasOverflow,
    landAtLatest: () => {
      stopAnimation()
      hold = null
      pinned = true
      writeBottom()
    },
    jumpToLatest: () => {
      hold = null
      pinned = true
      lastGestureAt = Number.NEGATIVE_INFINITY
      animateTo(maxScroll())
    },
    revealLatestTurn: () => {
      hold = null
      lastGestureAt = Number.NEGATIVE_INFINITY
      cancelAnimationFrame(revealFrame)
      let attempts = 0
      // The pending row renders a frame or two after the send.
      const run = () => {
        if (disposed) return
        const rows = scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)
        const turn =
          scroller.querySelector<HTMLElement>("[data-turn-reserve]") ??
          rows[rows.length - 1]
        if (!turn) {
          if (++attempts < 12) revealFrame = requestAnimationFrame(run)
          return
        }
        const delta =
          turn.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          TURN_TOP_INSET_PX
        // With the reservation in place the prompt's top-of-feed position is
        // the bottom of the feed, so the reader stays pinned through the
        // reply. A prompt taller than the viewport un-pins on settle via IO.
        pinned = true
        animateTo(scroller.scrollTop + delta)
      }
      revealFrame = requestAnimationFrame(run)
    },
    scrollToOffset: (top: number) => {
      hold = null
      pinned = false
      animateTo(top)
    },
    capture,
    restore: (snapshot: ChatScrollSnapshot) => {
      stopAnimation()
      if (snapshot.atBottom || !snapshot.anchor) {
        controller.landAtLatest()
        return !!snapshot.atBottom
      }
      pinned = false
      hold = { anchor: snapshot.anchor, until: now() + 1500 }
      applyHold()
      return !!scroller.querySelector(
        `.message-pair[data-message-id="${escapeAttributeValue(snapshot.anchor.messageId)}"]`
      )
    },
    holdReadingPosition: () => {
      const anchor = findVisibleMessageAnchor(scroller)
      if (!anchor) return
      hold = { anchor, until: now() + 2500 }
    },
    dispose: () => {
      disposed = true
      stopAnimation()
      resizeObserver?.disconnect()
      childObserver.disconnect()
      bottomObserver?.disconnect()
      topObserver?.disconnect()
      scroller.removeEventListener("wheel", noteGesture)
      scroller.removeEventListener("touchstart", onTouchStart)
      scroller.removeEventListener("touchmove", noteGesture)
      scroller.removeEventListener("touchend", onTouchEnd)
      scroller.removeEventListener("touchcancel", onTouchEnd)
      scroller.removeEventListener("pointerdown", onPointerDown)
      scroller.removeEventListener("scroll", onScroll)
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("ditto:simulated-user-scroll", noteGesture)
      if (activeFeed?.controller === controller) activeFeed = null
    },
  }
  return controller
}

/* ------------------------------------------------------------------------ *
 * Leave-and-return reading position
 *
 * Opening Folders/Settings/... swaps the main surface and unmounts the
 * transcript; coming back mounts a fresh one. The departure is captured
 * synchronously while the scroller is still mounted and handed back to the
 * next mount of the same feed. Only a mid-history reader is remembered. An
 * explicit chat selection always opens at the newest message (useThreads
 * clears the memory).
 * ------------------------------------------------------------------------ */

let activeFeed: { key: string; controller: ScrollController } | null = null
let chatSurfaceReturn: { key: string; snapshot: ChatScrollSnapshot } | null =
  null

/** The mounted main transcript, `${userID}:${kgID}:${threadId}`. */
export const setActiveChatFeed = (
  key: string | null,
  controller: ScrollController | null
) => {
  activeFeed = key && controller ? { key, controller } : null
}

export const activeChatScrollController = (): ScrollController | null =>
  activeFeed?.controller ?? null

const isMidHistory = (snapshot: ChatScrollSnapshot | null) =>
  !!snapshot &&
  !snapshot.atBottom &&
  !!snapshot.anchor &&
  snapshot.scrollTop > 2

/** Must run synchronously *before* the surface signal changes. */
export const rememberChatSurfaceDeparture = () => {
  const feed = activeFeed
  if (!feed) {
    chatSurfaceReturn = null
    return
  }
  const snapshot = feed.controller.capture()
  chatSurfaceReturn =
    snapshot && isMidHistory(snapshot) ? { key: feed.key, snapshot } : null
}

/** Consume the remembered position when it belongs to `key`. */
export const takeChatSurfaceReturn = (
  key: string
): ChatScrollSnapshot | null => {
  const remembered = chatSurfaceReturn
  chatSurfaceReturn = null
  return remembered?.key === key ? remembered.snapshot : null
}

/** Forget it — an explicit chat selection always opens at the newest message. */
export const clearChatSurfaceReturn = () => {
  chatSurfaceReturn = null
}
