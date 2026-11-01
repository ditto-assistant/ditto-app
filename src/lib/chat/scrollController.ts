import { type Accessor, createSignal } from "solid-js"

/**
 * ScrollController — the one owner of a chat feed's scroll position.
 *
 * Nothing else in the app writes `scrollTop` on `.messages-scroll-view`. The
 * layout does most of the work that used to need JS:
 *
 * - The last turn has `min-height: calc(100cqh - <insets>)` on a
 *   `container-type: size` scroller, so "the bottom" of the feed puts the
 *   newest prompt at the top of the viewport with room for its answer below.
 *   No gesture buffer is ever expanded, collapsed or retained; when the
 *   keyboard changes the scroller's height, `cqh` changes with it.
 * - An IntersectionObserver on a bottom sentinel answers "is the reader near
 *   the latest message" for Jump-to-latest without reading geometry on scroll.
 *
 * The controller owns three behaviours and every write goes through `write`:
 *
 * 1. Follow: while the reader is at the bottom, any growth of the content or
 *    shrink of the viewport keeps them at the bottom. Scrolling up by hand
 *    stops following; scrolling back to the bottom (or Jump to latest)
 *    resumes it.
 * 2. Anchor: while the reader is not following, the first visible row keeps
 *    its offset from the top of the viewport through layout changes above it
 *    (history prepends, virtualized rows mounting at their real height,
 *    images, width reflow). Native `overflow-anchor` is turned off on the
 *    scroller so there is exactly one corrector, on every engine.
 * 3. Land: opening a feed puts the reader at the latest message, or resumes
 *    the row they left when they come back to the same feed.
 */

export const CHAT_SCROLL_SELECTOR = ".messages-scroll-view"
export const FEED_ROW_SELECTOR = "[data-feed-row]"

/** Within this distance of the end a reader's own scroll resumes following. */
const FOLLOW_TOLERANCE_PX = 8
/** A scroll landing at the top from further down than this, unasked, is a reset. */
const RESET_MIN_PX = 40
/** Input this recent makes a scroll the reader's own. */
const INTENT_WINDOW_MS = 800
/** Give up on a smooth scroll that never reports reaching its target. */
const ANIMATION_TIMEOUT_MS = 1400
/** Re-pick the anchor row once scrolling pauses for this long. */
const ANCHOR_IDLE_MS = 120
/** Where the send lift puts the newest prompt (matches the CSS inset). */
const LIFT_TOP_INSET_PX = 12
/** Frames a resumed position may take to find its row after a remount. */
const LAND_RETRY_FRAMES = 12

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

export type ScrollWriteReason =
  | "follow"
  | "anchor"
  | "latest"
  | "offset"
  | "land"
  | "resume"
  | "reset-recovery"
  | "hold"

interface Anchor {
  el: HTMLElement
  key: string | null
  /** Expected offset of the row's top from the viewport's top. */
  offset: number
}

interface RememberedPosition {
  feedKey: string
  rowKey: string
  offset: number
}

export interface ChatScrollStats {
  writes: Record<ScrollWriteReason, number>
  corrections: number
}

export interface ChatScrollController {
  /** Wire the controller to its DOM. Returns the detach function. */
  attach(elements: {
    scroller: HTMLElement
    content: HTMLElement
    bottomSentinel: HTMLElement
    topSentinel: HTMLElement
  }): () => void
  scroller: Accessor<HTMLElement | undefined>
  /** The bottom sentinel is within the jump threshold of the viewport. */
  nearBottom: Accessor<boolean>
  /** The top sentinel is visible: the reader is at the oldest loaded row. */
  atTop: Accessor<boolean>
  /** The reader is following the latest content. */
  following: Accessor<boolean>
  /**
   * Go to the latest message. `follow: false` is the send lift: the newest
   * row is brought to the top (its min-height makes that the end of the
   * feed) and its answer then grows below without the feed following it.
   */
  scrollToLatest(options?: { smooth?: boolean; follow?: boolean }): void
  /** Bring a scroll offset to the top of the feed, as the reader's choice. */
  scrollToOffset(top: number, options?: { smooth?: boolean }): void
  /** Center an element of the feed in the viewport (scrollIntoView, owned). */
  reveal(element: HTMLElement): void
  /**
   * Measure the anchor row now. Call immediately BEFORE a planned layout
   * change (virtual rows mounting, a prepend) so the correction after it is
   * computed against a clean measurement.
   */
  capture(): void
  /**
   * Keep one element at its current viewport offset for `durationMs` while the
   * content around it settles. Reader input ends the hold; with
   * `yieldToScroll`, any scroll by someone else ends it too.
   */
  hold(
    element: HTMLElement,
    durationMs: number,
    options?: { yieldToScroll?: boolean }
  ): () => void
  /** Open a feed: resume the remembered row for `feedKey`, else the latest. */
  land(feedKey: string): void
  /** Remember the reading position of `feedKey` before its feed unmounts. */
  rememberDeparture(feedKey: string): void
  stats(): ChatScrollStats
}

const now = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now()

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const maxScrollOf = (el: HTMLElement) =>
  Math.max(0, el.scrollHeight - el.clientHeight)

const rowKeyOf = (el: HTMLElement): string | null =>
  el.dataset.feedRowKey ?? null

const findRowByKey = (content: HTMLElement, key: string) =>
  content.querySelector<HTMLElement>(
    `${FEED_ROW_SELECTOR}[data-feed-row-key="${CSS.escape(key)}"]`
  )

/** Remembered leave-and-return positions, one per feed key (module scope so
 * they survive the feed unmounting). Only a mid-history reader is remembered;
 * a following reader comes back to the latest message. */
let rememberedPosition: RememberedPosition | null = null

export function forgetChatReturnPosition(): void {
  rememberedPosition = null
}

export function createScrollController(
  options: {
    /** Rows the anchor is chosen from, in document order. */
    rowSelector?: string
    /** Bottom sentinel margin that still counts as "near the latest". */
    jumpThresholdPx?: number
    prefersReducedMotion?: () => boolean
  } = {}
): ChatScrollController {
  const rowSelector = options.rowSelector ?? FEED_ROW_SELECTOR
  const jumpThresholdPx = options.jumpThresholdPx ?? 150
  const reducedMotion = () => options.prefersReducedMotion?.() ?? false

  const [scroller, setScroller] = createSignal<HTMLElement | undefined>()
  const [nearBottom, setNearBottom] = createSignal(true)
  const [atTop, setAtTop] = createSignal(true)
  const [following, setFollowingSignal] = createSignal(true)
  let followingNow = true
  const setFollowing = (next: boolean) => {
    if (followingNow === next) return
    followingNow = next
    setFollowingSignal(next)
  }

  let el: HTMLElement | undefined
  let content: HTMLElement | undefined
  let lastTop = 0
  let pendingWrite: number | null = null
  let intentAt = -Infinity
  /** Direction of the reader's last input: 1 toward the latest, -1 away,
   * 0 unknown (a scrollbar drag). Following resumes only on 1 or 0. */
  let intentDir = 0
  let touching = false
  let touchY = 0
  let anchor: Anchor | null = null
  let animation: {
    target: "bottom" | number
    until: number
    /** Recomputes a moving target (the send lift) after layout changes. */
    retarget?: () => number | null
  } | null = null
  let held: {
    el: HTMLElement
    offset: number
    until: number
    yieldToScroll: boolean
  } | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let landRun = 0

  const stats: ChatScrollStats = {
    writes: {
      follow: 0,
      anchor: 0,
      latest: 0,
      offset: 0,
      land: 0,
      resume: 0,
      "reset-recovery": 0,
      hold: 0,
    },
    corrections: 0,
  }

  // ---------------------------------------------------------------- writes

  /** The single place that moves the feed. */
  const write = (top: number, reason: ScrollWriteReason): boolean => {
    if (!el) return false
    const next = clamp(top, 0, maxScrollOf(el))
    if (Math.abs(el.scrollTop - next) < 0.5) return false
    pendingWrite = next
    el.scrollTop = next
    // Reading back after the write is the "did it land" check: a clamped or
    // ignored write must not be recorded as the reader's position.
    lastTop = el.scrollTop
    stats.writes[reason] += 1
    return true
  }

  const animateTo = (target: "bottom" | number) => {
    if (!el) return
    const top = target === "bottom" ? maxScrollOf(el) : target
    if (reducedMotion()) {
      animation = null
      write(top, target === "bottom" ? "latest" : "offset")
      return
    }
    animation = {
      target: target === "bottom" ? "bottom" : clamp(top, 0, maxScrollOf(el)),
      until: now() + ANIMATION_TIMEOUT_MS,
    }
    pendingWrite = null
    stats.writes[target === "bottom" ? "latest" : "offset"] += 1
    el.scrollTo({ top, behavior: "smooth" })
  }

  const finishAnimation = () => {
    if (!animation || !el) return
    const wasBottom = animation.target === "bottom"
    animation = null
    if (wasBottom) {
      setFollowing(true)
      write(maxScrollOf(el), "latest")
    }
    lastTop = el.scrollTop
    pickAnchor()
  }

  // --------------------------------------------------------------- anchors

  const viewportTop = () => el?.getBoundingClientRect().top ?? 0

  /** First row whose bottom is below the top of the viewport (binary search). */
  const pickAnchor = () => {
    if (!el || !content) return
    if (held) return
    const rows = content.querySelectorAll<HTMLElement>(rowSelector)
    if (rows.length === 0) {
      anchor = null
      return
    }
    const boundary = viewportTop() + 1
    let low = 0
    let high = rows.length - 1
    let found = rows.length - 1
    while (low <= high) {
      const middle = (low + high) >> 1
      if (rows[middle].getBoundingClientRect().bottom > boundary) {
        found = middle
        high = middle - 1
      } else {
        low = middle + 1
      }
    }
    const row = rows[found]
    anchor = {
      el: row,
      key: rowKeyOf(row),
      offset: row.getBoundingClientRect().top - viewportTop(),
    }
  }

  const resolveAnchorElement = (): HTMLElement | null => {
    if (!anchor || !content) return null
    if (anchor.el.isConnected && content.contains(anchor.el)) return anchor.el
    if (!anchor.key) return null
    const replacement = findRowByKey(content, anchor.key)
    if (replacement) anchor.el = replacement
    return replacement
  }

  /** Put the anchor row back at its expected offset after a layout change. */
  const correctAnchor = () => {
    if (!el) return
    if (held) {
      if (!held.el.isConnected || now() > held.until) {
        held = null
      } else {
        const drift =
          held.el.getBoundingClientRect().top - viewportTop() - held.offset
        if (Math.abs(drift) > 0.5) {
          stats.corrections += 1
          write(el.scrollTop + drift, "hold")
        }
        return
      }
    }
    const row = resolveAnchorElement()
    if (row && anchor) {
      const drift =
        row.getBoundingClientRect().top - viewportTop() - anchor.offset
      if (Math.abs(drift) > 0.5) {
        stats.corrections += 1
        write(el.scrollTop + drift, "anchor")
      }
    }
    // Re-pick from a clean layout so the next correction measures a row that
    // is actually on screen.
    pickAnchor()
  }

  // ------------------------------------------------------------- reactions

  const pinIfFollowing = () => {
    if (!el) return false
    if (!followingNow) return false
    write(maxScrollOf(el), "follow")
    return true
  }

  const looksLikeReset = () =>
    !!el &&
    el.scrollTop <= 2 &&
    lastTop > RESET_MIN_PX &&
    !touching &&
    now() - intentAt > INTENT_WINDOW_MS

  /** An unasked jump to the top (a detached-and-reattached scroller, a
   * browser reset): put the reader back where they were. */
  const recoverReset = () => {
    if (!el) return
    stats.corrections += 1
    if (followingNow) write(maxScrollOf(el), "reset-recovery")
    else write(lastTop, "reset-recovery")
  }

  const onLayoutChange = () => {
    if (!el || !el.isConnected || el.clientHeight <= 0) return
    if (pendingWrite === null && !animation && looksLikeReset()) {
      recoverReset()
      return
    }
    if (animation) {
      if (animation.target === "bottom") {
        // The content grew under a smooth scroll to the latest: retarget it.
        el.scrollTo({ top: maxScrollOf(el), behavior: "smooth" })
      } else if (animation.retarget) {
        const next = animation.retarget()
        if (next !== null && Math.abs(next - animation.target) > 1) {
          animation.target = clamp(next, 0, maxScrollOf(el))
          el.scrollTo({ top: animation.target, behavior: "smooth" })
        }
      }
      return
    }
    // A held element wins over following: the person is looking at it.
    if (held && held.el.isConnected && now() <= held.until) {
      correctAnchor()
      return
    }
    held = null
    if (pinIfFollowing()) return
    correctAnchor()
  }

  const scheduleIdleAnchor = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      if (!animation && pendingWrite === null) pickAnchor()
    }, ANCHOR_IDLE_MS)
  }

  const onScroll = () => {
    if (!el) return
    const top = el.scrollTop
    const delta = top - lastTop

    // Our own instant write arriving as an event.
    if (pendingWrite !== null && Math.abs(top - pendingWrite) < 1) {
      pendingWrite = null
      lastTop = top
      return
    }
    pendingWrite = null

    if (held?.yieldToScroll && Math.abs(delta) > 1) held = null

    if (animation) {
      const target =
        animation.target === "bottom" ? maxScrollOf(el) : animation.target
      if (Math.abs(top - target) < 1 || now() > animation.until) {
        finishAnimation()
      } else {
        lastTop = top
      }
      return
    }

    if (looksLikeReset()) {
      recoverReset()
      return
    }

    // Tracked arithmetically, never re-measured here: a layout read in the
    // scroll handler would fold an uncorrected shift into the anchor.
    if (anchor) anchor.offset -= delta

    // Only the reader's own scrolling starts following (reaching the end);
    // anything that moves the feed away from the end stops it.
    const recentIntent = touching || now() - intentAt < INTENT_WINDOW_MS
    const distance = maxScrollOf(el) - top
    if (distance > FOLLOW_TOLERANCE_PX) setFollowing(false)
    // A smooth scroll still in flight when the reader wheels up also lands
    // at the end; only input that itself points down resumes following.
    else if (recentIntent && delta >= 0 && intentDir >= 0) setFollowing(true)
    lastTop = top
    scheduleIdleAnchor()
  }

  const markIntent = (dir = 0) => {
    intentAt = now()
    intentDir = dir
    animation = null
    held = null
  }
  const DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End", " ", "Spacebar"])

  const onKeyDown = (event: KeyboardEvent) => {
    if (!SCROLL_KEYS.has(event.key)) return
    const target = event.target as HTMLElement | null
    const tag = target?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable)
      return
    markIntent(DOWN_KEYS.has(event.key) && !event.shiftKey ? 1 : -1)
  }

  // ------------------------------------------------------------------ API

  const attach: ChatScrollController["attach"] = (elements) => {
    el = elements.scroller
    content = elements.content
    setScroller(el)
    lastTop = el.scrollTop

    const abort = new AbortController()
    const signal = abort.signal
    el.addEventListener("scroll", onScroll, { passive: true, signal })
    el.addEventListener(
      "wheel",
      (event: WheelEvent) => markIntent(Math.sign(event.deltaY)),
      { passive: true, signal }
    )
    el.addEventListener(
      "touchstart",
      (event: TouchEvent) => {
        touching = true
        touchY = event.touches[0]?.clientY ?? 0
        markIntent(intentDir)
      },
      { passive: true, signal }
    )
    el.addEventListener(
      "touchmove",
      (event: TouchEvent) => {
        const y = event.touches[0]?.clientY ?? touchY
        // A finger moving up scrolls the content toward the latest.
        markIntent(y < touchY ? 1 : y > touchY ? -1 : intentDir)
        touchY = y
      },
      { passive: true, signal }
    )
    const endTouch = () => {
      touching = false
      intentAt = now()
    }
    el.addEventListener("touchend", endTouch, { passive: true, signal })
    el.addEventListener("touchcancel", endTouch, { passive: true, signal })
    el.addEventListener("pointerdown", () => markIntent(0), {
      passive: true,
      signal,
    })
    el.addEventListener(
      "scrollend",
      () => {
        if (animation) finishAnimation()
      },
      { passive: true, signal }
    )
    document.addEventListener("keydown", onKeyDown, { passive: true, signal })

    // ResizeObserver delivers after layout and before paint, so a follow pin
    // or anchor correction made here never shows an intermediate frame.
    // Absent in jsdom; the controller then only reacts to scroll events.
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(onLayoutChange)
    resize?.observe(el)
    resize?.observe(content)

    if (typeof IntersectionObserver === "undefined") {
      return () => {
        abort.abort()
        resize?.disconnect()
        clearTimeout(idleTimer)
        landRun += 1
        animation = null
        held = null
        anchor = null
        if (el === elements.scroller) {
          el = undefined
          content = undefined
          setScroller(undefined)
        }
      }
    }
    const bottomObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setNearBottom(entry.isIntersecting)
      },
      { root: el, rootMargin: `0px 0px ${jumpThresholdPx}px 0px` }
    )
    bottomObserver.observe(elements.bottomSentinel)
    const topObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setAtTop(entry.isIntersecting)
      },
      { root: el, rootMargin: "8px 0px 0px 0px" }
    )
    topObserver.observe(elements.topSentinel)

    return () => {
      abort.abort()
      resize?.disconnect()
      bottomObserver.disconnect()
      topObserver.disconnect()
      clearTimeout(idleTimer)
      landRun += 1
      animation = null
      held = null
      anchor = null
      if (el === elements.scroller) {
        el = undefined
        content = undefined
        setScroller(undefined)
      }
    }
  }

  const scrollToLatest: ChatScrollController["scrollToLatest"] = (opts) => {
    landRun += 1
    held = null
    const follow = opts?.follow ?? true
    setFollowing(follow)
    // After the rows that triggered this have rendered: a `<For>` lags the
    // effect that asked, so measuring now would aim at the previous end.
    queueMicrotask(() => {
      if (!el || !content) return
      if (!follow) {
        // The lift: the newest row's top at the top inset. Its min-height
        // guarantees this offset is reachable without a buffer. Recomputed
        // while the scroll runs, in case the row renders a frame late.
        const liftTarget = (): number | null => {
          if (!el || !content) return null
          const rows = content.querySelectorAll<HTMLElement>(rowSelector)
          const last = rows[rows.length - 1]
          if (!last) return null
          return (
            el.scrollTop +
            last.getBoundingClientRect().top -
            viewportTop() -
            LIFT_TOP_INSET_PX
          )
        }
        const target = liftTarget()
        if (target !== null) {
          if (opts?.smooth && !reducedMotion()) {
            animateTo(target)
            if (animation) animation.retarget = liftTarget
          } else {
            write(target, "latest")
          }
          return
        }
      }
      if (opts?.smooth) animateTo("bottom")
      else write(maxScrollOf(el), "latest")
    })
  }

  const scrollToOffset: ChatScrollController["scrollToOffset"] = (
    top,
    opts
  ) => {
    if (!el) return
    landRun += 1
    held = null
    const target = clamp(top, 0, maxScrollOf(el))
    setFollowing(maxScrollOf(el) - target <= FOLLOW_TOLERANCE_PX)
    const far = Math.abs(target - el.scrollTop) > el.clientHeight * 3
    if (opts?.smooth === false || far) {
      write(target, "offset")
      pickAnchor()
    } else {
      animateTo(target)
    }
  }

  const reveal = (element: HTMLElement) => {
    if (!el || !el.contains(element)) return
    const rect = element.getBoundingClientRect()
    const offset = rect.top - viewportTop()
    scrollToOffset(
      el.scrollTop + offset - Math.max(0, (el.clientHeight - rect.height) / 2)
    )
  }

  const capture = () => {
    if (!el || animation || followingNow) return
    pickAnchor()
  }

  const hold: ChatScrollController["hold"] = (
    element,
    durationMs,
    opts = {}
  ) => {
    if (!el) return () => {}
    held = {
      el: element,
      offset: element.getBoundingClientRect().top - viewportTop(),
      until: now() + durationMs,
      yieldToScroll: !!opts.yieldToScroll,
    }
    const mine = held
    return () => {
      if (held === mine) held = null
      pickAnchor()
    }
  }

  const land = (feedKey: string) => {
    const run = ++landRun
    animation = null
    held = null
    const remembered =
      rememberedPosition?.feedKey === feedKey ? rememberedPosition : null
    rememberedPosition = null

    if (!remembered) {
      setFollowing(true)
      queueMicrotask(() => {
        if (run !== landRun || !el) return
        write(maxScrollOf(el), "land")
      })
      return
    }

    // Resume the row the reader left. A remount has no rows to measure for a
    // frame or two, so retry over a bounded budget; give up to the latest
    // message rather than leave the reader at 0.
    setFollowing(false)
    let attempts = 0
    const tryResume = () => {
      if (run !== landRun || !el || !content) return
      const row = findRowByKey(content, remembered.rowKey)
      if (row && el.clientHeight > 0) {
        const drift =
          row.getBoundingClientRect().top - viewportTop() - remembered.offset
        write(el.scrollTop + drift, "resume")
        anchor = { el: row, key: remembered.rowKey, offset: remembered.offset }
        const landed =
          Math.abs(
            row.getBoundingClientRect().top - viewportTop() - remembered.offset
          ) < 2
        if (landed) return
      }
      attempts += 1
      if (attempts < LAND_RETRY_FRAMES) {
        requestAnimationFrame(tryResume)
        return
      }
      if (!row) {
        setFollowing(true)
        write(maxScrollOf(el), "land")
      }
    }
    queueMicrotask(tryResume)
  }

  const rememberDeparture = (feedKey: string) => {
    if (!el || !content || el.clientHeight <= 0 || followingNow) {
      rememberedPosition = null
      return
    }
    pickAnchor()
    if (!anchor?.key) {
      rememberedPosition = null
      return
    }
    rememberedPosition = { feedKey, rowKey: anchor.key, offset: anchor.offset }
  }

  return {
    attach,
    scroller,
    nearBottom,
    atTop,
    following,
    scrollToLatest,
    scrollToOffset,
    reveal,
    capture,
    hold,
    land,
    rememberDeparture,
    stats: () => stats,
  }
}

// ------------------------------------------------------------------ registry
//
// The main chat feed's controller, for the few callers outside the feed's
// component tree that need it (leaving the chat surface, a card asking to be
// held in place, the simulator's probes).

let mainController: ChatScrollController | null = null
let mainFeedKey: string | null = null

export function setMainChatScroll(
  controller: ChatScrollController | null,
  feedKey: string | null
): void {
  mainController = controller
  mainFeedKey = feedKey
}

export function mainChatScroll(): ChatScrollController | null {
  return mainController
}

/** Remember where the reader was as the chat surface is left. Must run before
 * the surface signal changes: a detached scroller measures as 0. */
export function rememberChatDeparture(): void {
  if (!mainController || mainFeedKey === null) {
    forgetChatReturnPosition()
    return
  }
  mainController.rememberDeparture(mainFeedKey)
}

/** Center `element` in its scroller: through the controller in the main
 * feed, natively anywhere else (a card shown outside the feed). */
export function revealChatElement(element: HTMLElement): void {
  if (mainController && element.closest(CHAT_SCROLL_SELECTOR)) {
    mainController.reveal(element)
    return
  }
  element.scrollIntoView?.({ block: "center", behavior: "smooth" })
}

/** Keep `element` (inside the main chat feed) where the reader sees it. */
export function holdChatElement(
  element: HTMLElement,
  durationMs: number,
  options?: { yieldToScroll?: boolean }
): () => void {
  if (!element.closest(CHAT_SCROLL_SELECTOR)) return () => {}
  return mainController?.hold(element, durationMs, options) ?? (() => {})
}
