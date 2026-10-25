import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

export const DEFAULT_CHAT_SCROLL_SELECTOR = ".messages-scroll-view"

const TOP_RESET_TOLERANCE_PX = 2
const ANCHOR_VISIBILITY_GUARD_PX = 4

export interface ChatScrollMetrics {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  maxScroll: number
  distanceFromBottom: number
  fractionFromTop: number
  wasAtBottom: boolean
  wasAtTop: boolean
}

export interface ChatScrollAnchor {
  messageId: string
  offsetTop: number
}

export interface ChatScrollSnapshot extends ChatScrollMetrics {
  anchor?: ChatScrollAnchor
}

export type ChatScrollRestoreMode = "ratio" | "prepend" | "anchor-only"

declare global {
  interface Window {
    __dittoChatStreamReaderSnapshot?: ChatScrollSnapshot | null
  }
}

interface RestoreOptions {
  container?: HTMLElement | null
  selector?: string
  mode?: ChatScrollRestoreMode
}

const resolveContainer = (
  containerOrSelector?: HTMLElement | string | null
): HTMLElement | null => {
  if (containerOrSelector instanceof HTMLElement) return containerOrSelector

  const selector = containerOrSelector || DEFAULT_CHAT_SCROLL_SELECTOR
  return document.querySelector(selector) as HTMLElement | null
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const escapeAttributeValue = (value: string) =>
  typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(value)
    : value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')

const readMetrics = (container: HTMLElement): ChatScrollMetrics => {
  const scrollTop = container.scrollTop
  const scrollHeight = container.scrollHeight
  const clientHeight = container.clientHeight
  const maxScroll = Math.max(0, scrollHeight - clientHeight)
  const distanceFromBottom = maxScroll - scrollTop

  return {
    scrollTop,
    clientHeight,
    scrollHeight,
    maxScroll,
    distanceFromBottom,
    fractionFromTop: maxScroll > 0 ? scrollTop / maxScroll : 0,
    wasAtBottom:
      distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE,
    wasAtTop: scrollTop <= TOP_RESET_TOLERANCE_PX,
  }
}

const findVisibleMessageAnchor = (
  container: HTMLElement
): ChatScrollAnchor | undefined => {
  const containerRect = container.getBoundingClientRect()
  const topBoundary = containerRect.top + ANCHOR_VISIBILITY_GUARD_PX
  const bottomBoundary = containerRect.bottom - ANCHOR_VISIBILITY_GUARD_PX
  let bestAnchor: ChatScrollAnchor | undefined
  let bestDistance = Number.POSITIVE_INFINITY

  const rows = container.querySelectorAll<HTMLElement>(
    ".message-pair[data-message-id]"
  )

  for (const row of rows) {
    const messageId = row.dataset.messageId
    if (!messageId) continue

    const rowRect = row.getBoundingClientRect()
    if (rowRect.bottom <= topBoundary || rowRect.top >= bottomBoundary) {
      continue
    }

    const distanceFromViewportTop =
      rowRect.top <= topBoundary ? 0 : rowRect.top - topBoundary
    if (distanceFromViewportTop < bestDistance) {
      bestDistance = distanceFromViewportTop
      bestAnchor = {
        messageId,
        offsetTop: rowRect.top - containerRect.top,
      }
    }
  }

  return bestAnchor
}

export const readChatScrollMetrics = (
  containerOrSelector?: HTMLElement | string | null
): ChatScrollMetrics | null => {
  const container = resolveContainer(containerOrSelector)
  return container ? readMetrics(container) : null
}

export const captureChatScrollState = (
  containerOrSelector?: HTMLElement | string | null
): ChatScrollSnapshot | null => {
  const container = resolveContainer(containerOrSelector)
  if (!container) return null

  return {
    ...readMetrics(container),
    anchor: findVisibleMessageAnchor(container),
  }
}

export const restoreChatScrollState = (
  snapshot: ChatScrollSnapshot | null,
  options: RestoreOptions = {}
): boolean => {
  if (!snapshot) return false

  const container =
    options.container ??
    resolveContainer(options.selector || DEFAULT_CHAT_SCROLL_SELECTOR)
  if (!container) return false

  const mode = options.mode ?? "ratio"
  const nextMaxScroll = Math.max(
    0,
    container.scrollHeight - container.clientHeight
  )

  if (snapshot.wasAtBottom && mode !== "anchor-only") {
    container.scrollTop = nextMaxScroll
    return true
  }

  if (snapshot.anchor) {
    const anchorElement = container.querySelector<HTMLElement>(
      `.message-pair[data-message-id="${escapeAttributeValue(
        snapshot.anchor.messageId
      )}"]`
    )

    if (anchorElement) {
      const containerRect = container.getBoundingClientRect()
      const anchorRect = anchorElement.getBoundingClientRect()
      const currentOffsetTop = anchorRect.top - containerRect.top
      const offsetDelta = currentOffsetTop - snapshot.anchor.offsetTop
      container.scrollTop = clamp(
        container.scrollTop + offsetDelta,
        0,
        nextMaxScroll
      )
      return true
    }
  }

  if (mode === "anchor-only") return false

  if (mode === "prepend") {
    const heightDelta = container.scrollHeight - snapshot.scrollHeight
    container.scrollTop = clamp(
      snapshot.scrollTop + heightDelta,
      0,
      nextMaxScroll
    )
    return true
  }

  container.scrollTop = clamp(
    snapshot.fractionFromTop * nextMaxScroll,
    0,
    nextMaxScroll
  )
  return true
}

export const restoreChatScrollStateAfterFrames = (
  snapshot: ChatScrollSnapshot | null,
  options: RestoreOptions & { frames?: number } = {}
) => {
  const frames = Math.max(0, options.frames ?? 2)

  const run = (remainingFrames: number) => {
    if (remainingFrames <= 0) {
      restoreChatScrollState(snapshot, options)
      return
    }
    requestAnimationFrame(() => run(remainingFrames - 1))
  }

  run(frames)
}

/** True when the user is reading mid-history and scroll should not jump. */
export const shouldPreserveChatScroll = (
  snapshot: ChatScrollSnapshot | null
): snapshot is ChatScrollSnapshot =>
  !!snapshot &&
  !snapshot.wasAtBottom &&
  !snapshot.wasAtTop &&
  snapshot.maxScroll > 300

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

export const getChatStreamReaderSnapshot = (): ChatScrollSnapshot | null =>
  typeof window === "undefined"
    ? null
    : (window.__dittoChatStreamReaderSnapshot ?? null)

export const rememberChatStreamReaderSnapshot = (
  snapshot: ChatScrollSnapshot | null
): ChatScrollSnapshot | null => {
  if (!shouldPreserveChatScroll(snapshot) || typeof window === "undefined") {
    return null
  }

  window.__dittoChatStreamReaderSnapshot = snapshot
  return snapshot
}

export const clearChatStreamReaderSnapshot = (
  snapshot?: ChatScrollSnapshot | null
) => {
  if (typeof window === "undefined") return
  if (
    snapshot === undefined ||
    window.__dittoChatStreamReaderSnapshot === snapshot
  ) {
    window.__dittoChatStreamReaderSnapshot = null
  }
}

/** Restore a mid-history reading position after layout/DOM changes. */
export const restoreReaderScrollAfterLayout = (
  snapshot: ChatScrollSnapshot | null,
  options: RestoreOptions & { frames?: number } = {}
) => {
  if (!shouldPreserveChatScroll(snapshot)) return
  restoreChatScrollStateAfterFrames(snapshot, {
    ...options,
    mode: "anchor-only",
  })
}

/**
 * Run a layout mutation and restore the user's reading anchor when they were
 * not pinned to the bottom. Skips restore when already at bottom.
 */
export const preserveChatScrollThroughLayoutChange = (
  action: () => void,
  options: RestoreOptions = {}
) => {
  const snapshot = captureChatScrollState(options.container ?? options.selector)
  action()
  restoreReaderScrollAfterLayout(snapshot, options)
}

export const scrollChatFeedToBottom = (
  containerOrSelector?: HTMLElement | string | null
) => {
  const container = resolveContainer(containerOrSelector)
  if (!container) return
  container.scrollTop = Math.max(
    0,
    container.scrollHeight - container.clientHeight
  )
}

const GESTURE_BUFFER_FALLBACK_VALUE = "clamp(320px, 50vh, 640px)"
const GESTURE_BUFFER_MIN_PX = 320
const GESTURE_BUFFER_FALLBACK_MAX_PX = 640
const GESTURE_BUFFER_COLLAPSE_FALLBACK_MS = 450

/**
 * The gesture buffer's height in px. A feed with no height yet gets the CSS
 * fallback, which `parseFloat` cannot read; resolve it as the browser does, or
 * the buffer reads as none once the feed becomes visible.
 */
const gestureBufferPx = (listContainer: HTMLElement): number => {
  const value = listContainer.style.getPropertyValue("--gesture-buffer")
  if (value === GESTURE_BUFFER_FALLBACK_VALUE) {
    return Math.min(
      GESTURE_BUFFER_FALLBACK_MAX_PX,
      Math.max(GESTURE_BUFFER_MIN_PX, window.innerHeight * 0.5)
    )
  }
  return parseFloat(value) || 0
}

/**
 * Expand the streaming gesture buffer instantly (no expand animation).
 *
 * The buffer is a full scroll-viewport tall: the send-time slide-up
 * (`scrollPendingMessageIntoView`) can only lift the just-sent prompt to the
 * top of the feed if there is that much scrollable room below it. A fixed
 * `50vh` measured the window, not the feed, and on the V2 shell (header +
 * composer outside the scroll view) it left the prompt stranded mid-screen.
 */
export const expandGestureBuffer = (listContainer: HTMLElement) => {
  const scrollContainer = listContainer.closest(
    DEFAULT_CHAT_SCROLL_SELECTOR
  ) as HTMLElement | null
  const viewportHeight = scrollContainer?.clientHeight ?? 0
  const value =
    viewportHeight > 0
      ? `${Math.max(GESTURE_BUFFER_MIN_PX, Math.round(viewportHeight))}px`
      : GESTURE_BUFFER_FALLBACK_VALUE
  listContainer.style.setProperty("transition", "none")
  listContainer.style.setProperty("--gesture-buffer", value)
  requestAnimationFrame(() => {
    listContainer.style.removeProperty("transition")
  })
}

/** Reset the gesture buffer to nothing with no animation (thread switch). */
export const clearGestureBuffer = (listContainer: HTMLElement) => {
  listContainer.style.setProperty("transition", "none")
  listContainer.style.setProperty("--gesture-buffer", "0px")
  requestAnimationFrame(() => {
    listContainer.style.removeProperty("transition")
  })
}

/**
 * The latest turn and the row that ends the list. They differ when a status
 * row (summarizing, compaction) is rendered after the messages: the turn is
 * what the reader should see, the last row is where the content stops.
 */
const latestTurnRows = (listContainer: HTMLElement) => {
  const lastRow = listContainer.lastElementChild as HTMLElement | null
  if (!lastRow) return null
  const turns = listContainer.querySelectorAll<HTMLElement>(
    ":scope > .message-pair"
  )
  return { turn: turns[turns.length - 1] ?? lastRow, lastRow }
}

/**
 * The most empty space the latest turn can use: enough for its top to reach
 * the top of the scroll viewport, and no more. Any buffer beyond this is room
 * to scroll the whole turn out of view and sit on a blank feed.
 */
const gestureBufferRoomForLatestTurn = (
  scrollContainer: HTMLElement,
  turn: HTMLElement,
  lastRow: HTMLElement,
  reserve: number,
  lastRowMarginBottom: number
): number =>
  Math.max(
    0,
    Math.round(
      scrollContainer.clientHeight -
        reserve -
        lastRowMarginBottom -
        (lastRow.getBoundingClientRect().bottom -
          turn.getBoundingClientRect().top)
    )
  )

/**
 * Where to bring a reader back to when they have scrolled past the live turn
 * into the gesture buffer, or null when they have not. The buffer is a
 * viewport of empty space under the reply, there so a just-sent prompt can be
 * lifted to the top of the feed; scrolling down to follow the reply runs
 * straight into it and shows a blank feed. The furthest useful position is the
 * turn's top at the top of the viewport or, for a turn taller than the
 * viewport, its end at the bottom (where "Jump to latest" lands).
 */
export const streamingOverscrollTarget = (
  listContainer: HTMLElement
): number | null => {
  const scrollContainer = listContainer.closest(
    DEFAULT_CHAT_SCROLL_SELECTOR
  ) as HTMLElement | null
  const rows = latestTurnRows(listContainer)
  if (!scrollContainer || !rows) return null
  const buffer = gestureBufferPx(listContainer)
  if (buffer <= 0) return null
  const { scrollTop, scrollHeight, clientHeight } = scrollContainer
  const turnTop =
    scrollTop +
    rows.turn.getBoundingClientRect().top -
    scrollContainer.getBoundingClientRect().top
  const turnEnd = scrollHeight - clientHeight - buffer
  const limit = Math.max(0, turnTop, turnEnd)
  return scrollTop > limit + 1 ? Math.round(limit) : null
}

/**
 * How much of the gesture buffer to keep after a stream ends so the last
 * exchange stays exactly where the reader has it (ChatGPT keeps a viewport of
 * min-height on the latest turn for the same reason). Measures the empty
 * space currently visible between the last message and the bottom of the
 * scroll viewport, minus the list's own bottom reserve; collapsing to that
 * value changes nothing on screen, while collapsing to 0 would drag a short
 * answer from the top of the feed down to the composer. Never more than the
 * turn needs to sit at the top of the feed: a reader who scrolled past it into
 * the buffer would otherwise keep a blank screen for good.
 */
export const measureRetainedGestureBuffer = (
  listContainer: HTMLElement
): number => {
  const scrollContainer = listContainer.closest(
    DEFAULT_CHAT_SCROLL_SELECTOR
  ) as HTMLElement | null
  const rows = latestTurnRows(listContainer)
  if (!scrollContainer || !rows) return 0
  const { turn, lastRow } = rows
  const containerRect = scrollContainer.getBoundingClientRect()
  const rowRect = lastRow.getBoundingClientRect()
  const listStyle = getComputedStyle(listContainer)
  const reserve =
    parseFloat(listStyle.getPropertyValue("--chat-feed-bottom-reserve")) || 0
  const rowMarginBottom =
    parseFloat(getComputedStyle(lastRow).marginBottom) || 0
  const visibleGap = containerRect.bottom - rowRect.bottom
  return Math.min(
    Math.max(0, Math.round(visibleGap - rowMarginBottom - reserve)),
    gestureBufferRoomForLatestTurn(
      scrollContainer,
      turn,
      lastRow,
      reserve,
      rowMarginBottom
    )
  )
}

interface CollapseGestureBufferOptions {
  /** Skip the padding-bottom animation (reduced motion or mid-history reader). */
  instant?: boolean
  /** Reader position captured when the user intentionally moved during stream. */
  preserveSnapshot?: ChatScrollSnapshot | null
  /**
   * The reader manifested scroll intent at some point during the stream
   * (issue #1709). When true, the end-of-stream collapse must NEVER snap the
   * viewport to the bottom — even if geometry currently reads "near bottom"
   * (e.g. an in-progress upward gesture still within the bottom tolerance).
   * We collapse instantly and leave the reader exactly where they are.
   */
  userScrolled?: boolean
  /**
   * Buffer height (px) to keep instead of collapsing all the way to 0 — see
   * `measureRetainedGestureBuffer`. Defaults to 0.
   */
  retainPx?: number
}

/**
 * Collapse the streaming gesture buffer. Mid-history readers get an instant
 * collapse with anchor preservation; bottom-pinned users get the smooth CSS
 * transition with scroll explicitly pinned during the animation.
 */
export const collapseGestureBuffer = (
  listContainer: HTMLElement,
  options: CollapseGestureBufferOptions = {}
): (() => void) => {
  const scrollContainer = listContainer.closest(
    DEFAULT_CHAT_SCROLL_SELECTOR
  ) as HTMLElement | null
  const explicitSnapshot =
    options.preserveSnapshot ?? getChatStreamReaderSnapshot()
  const snapshot =
    explicitSnapshot ??
    (scrollContainer ? captureChatScrollState(scrollContainer) : null)
  const hasExplicitReaderSnapshot = shouldPreserveChatScroll(explicitSnapshot)
  // Respect an in-progress upward gesture: if the reader took over scrolling at
  // any point during the stream, never snap to bottom on collapse (#1709).
  const readerMovedDuringStream = options.userScrolled === true
  const instant =
    options.instant === true ||
    hasExplicitReaderSnapshot ||
    readerMovedDuringStream ||
    shouldPreserveChatScroll(snapshot)
  const collapsedValue = `${Math.max(0, Math.round(options.retainPx ?? 0))}px`

  if (instant) {
    const collapseInstantly = () => {
      listContainer.style.setProperty("transition", "none")
      listContainer.style.setProperty("--gesture-buffer", collapsedValue)
      requestAnimationFrame(() => {
        listContainer.style.removeProperty("transition")
      })
    }

    if (
      snapshot?.wasAtBottom &&
      scrollContainer &&
      !hasExplicitReaderSnapshot &&
      !readerMovedDuringStream
    ) {
      collapseInstantly()
      scrollChatFeedToBottom(scrollContainer)
      requestAnimationFrame(() => scrollChatFeedToBottom(scrollContainer))
    } else {
      collapseInstantly()
      restoreReaderScrollAfterLayout(
        snapshot,
        scrollContainer ? { container: scrollContainer } : {}
      )
    }
    clearChatStreamReaderSnapshot(explicitSnapshot)
    return () => {}
  }

  listContainer.style.setProperty("--gesture-buffer", collapsedValue)
  if (!scrollContainer) {
    clearChatStreamReaderSnapshot(explicitSnapshot)
    return () => {}
  }

  let rafId = 0
  let done = false

  const finish = () => {
    if (done) return
    done = true
    cancelAnimationFrame(rafId)
    listContainer.removeEventListener("transitionend", onTransitionEnd)
    scrollChatFeedToBottom(scrollContainer)
  }

  const pinToBottom = () => {
    if (done) return
    scrollChatFeedToBottom(scrollContainer)
    rafId = requestAnimationFrame(pinToBottom)
  }

  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName !== "padding-bottom") return
    finish()
  }

  rafId = requestAnimationFrame(pinToBottom)
  listContainer.addEventListener("transitionend", onTransitionEnd)
  const fallbackTimer = setTimeout(finish, GESTURE_BUFFER_COLLAPSE_FALLBACK_MS)

  return () => {
    clearTimeout(fallbackTimer)
    finish()
    clearChatStreamReaderSnapshot(explicitSnapshot)
  }
}

/* ------------------------------------------------------------------------ *
 * Leave-and-return reading position
 *
 * V2 has no right-hand pane. Opening Folders/Social/Search/Settings swaps the
 * whole main surface, which unmounts the transcript; coming back mounts a
 * fresh one, and CustomScrollToBottom's fresh-load latch pins it to the newest
 * message. That is right for *opening a chat* and wrong for *coming back to
 * the one you were reading* — a glance at Folders threw a mid-thread reader
 * back to the bottom of a long thread.
 *
 * So the departure is captured synchronously (while the container is still
 * mounted and measurable) and handed back to the next mount of the same feed.
 * Only a mid-history reader is remembered — `shouldPreserveChatScroll` — so a
 * bottom-pinned or top-parked reader keeps today's behavior exactly.
 *
 * Selecting a chat stays an explicit "take me to the newest message": every
 * setActiveThreadId call clears the memory (see useThreads).
 * ------------------------------------------------------------------------ */

let activeChatFeedKey: string | null = null
let chatSurfaceReturn: { key: string; snapshot: ChatScrollSnapshot } | null =
  null

/** Identity of the mounted transcript, `${userID}:${kgID}:${threadId}`. */
export const setActiveChatFeedKey = (key: string | null) => {
  activeChatFeedKey = key
}

/**
 * Remember where the reader was as the chat surface is left. Must run
 * synchronously *before* the surface signal changes — a detached container
 * measures as scrollTop 0.
 */
export const rememberChatSurfaceDeparture = () => {
  const key = activeChatFeedKey
  if (key === null) {
    chatSurfaceReturn = null
    return
  }
  const snapshot = captureChatScrollState()
  chatSurfaceReturn = shouldPreserveChatScroll(snapshot)
    ? { key, snapshot }
    : null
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

/**
 * Keep one element where the reader sees it while the content around it
 * settles: a card that just changed shape (a workflow proposal turning into
 * the live workflow card) and the refetches that follow must not scroll the
 * thing the person clicked out from under them. Corrects the scroll offset
 * every frame for `durationMs`, and stops at once when the person scrolls.
 * With `yieldToScroll`, any other scroll of the feed (Jump to latest, a pin
 * to the bottom) also ends the hold instead of being undone: use it when the
 * change wasn't the person's own click. With `keepRoom`, an element near the
 * end of the feed that would otherwise slide down as the content above the
 * fold shrinks keeps its place too: the missing scroll room is added to the
 * feed's kept empty space (the gesture buffer, which "Jump to latest" already
 * ignores). Returns a function that stops early.
 */
export const holdChatElementInPlace = (
  element: HTMLElement,
  durationMs = 1_500,
  options: { yieldToScroll?: boolean; keepRoom?: boolean } = {}
): (() => void) => {
  const container = element.closest<HTMLElement>(DEFAULT_CHAT_SCROLL_SELECTOR)
  if (!container) return () => {}
  const offsetOf = () =>
    element.getBoundingClientRect().top - container.getBoundingClientRect().top
  const target = offsetOf()
  let expectedScrollTop = container.scrollTop
  const until = performance.now() + durationMs
  let frame = 0
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(frame)
    for (const type of USER_SCROLL_EVENTS)
      container.removeEventListener(type, stop)
  }
  for (const type of USER_SCROLL_EVENTS)
    container.addEventListener(type, stop, { passive: true })
  const tick = () => {
    if (stopped) return
    if (!element.isConnected) return stop()
    if (
      options.yieldToScroll &&
      Math.abs(container.scrollTop - expectedScrollTop) > 1
    )
      return stop()
    const drift = offsetOf() - target
    if (Math.abs(drift) > 1) {
      const wanted = container.scrollTop + drift
      let max = Math.max(0, container.scrollHeight - container.clientHeight)
      const list = container.firstElementChild as HTMLElement | null
      if (options.keepRoom && list && wanted > max) {
        const kept =
          parseFloat(list.style.getPropertyValue("--gesture-buffer")) || 0
        list.style.setProperty("transition", "none")
        list.style.setProperty(
          "--gesture-buffer",
          `${Math.ceil(kept + wanted - max)}px`
        )
        requestAnimationFrame(() => list.style.removeProperty("transition"))
        max = Math.max(0, container.scrollHeight - container.clientHeight)
      }
      container.scrollTop = clamp(wanted, 0, max)
      expectedScrollTop = container.scrollTop
    }
    if (performance.now() >= until) return stop()
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return stop
}

const USER_SCROLL_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"]

/**
 * Let the newest turn grow into the empty space kept under it. After a stream
 * the gesture buffer is retained so a short answer stays where the reader has
 * it; content added to that turn later (a workflow suggestion arriving after
 * the reply) would otherwise push that empty space further down and offer
 * "Jump to latest" with nothing new below. Call before the change; the
 * returned function, called after it, gives the growth back from the buffer.
 * Does nothing for a turn that isn't the newest, or with no buffer kept.
 */
export const growIntoGestureBuffer = (row: HTMLElement): (() => void) => {
  const list = row.closest<HTMLElement>(DEFAULT_CHAT_SCROLL_SELECTOR)
    ?.firstElementChild as HTMLElement | null
  if (!list || !list.lastElementChild?.contains(row)) return () => {}
  const before = row.getBoundingClientRect().height
  return () =>
    requestAnimationFrame(() => {
      if (!row.isConnected || !list.lastElementChild?.contains(row)) return
      const grew = row.getBoundingClientRect().height - before
      const kept =
        parseFloat(list.style.getPropertyValue("--gesture-buffer")) || 0
      if (grew <= 0 || kept <= 0) return
      list.style.setProperty("transition", "none")
      list.style.setProperty(
        "--gesture-buffer",
        `${Math.max(0, Math.round(kept - grew))}px`
      )
      requestAnimationFrame(() => list.style.removeProperty("transition"))
    })
}
