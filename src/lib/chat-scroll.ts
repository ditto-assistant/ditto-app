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

const GESTURE_BUFFER_VALUE = "clamp(320px, 50vh, 640px)"
const GESTURE_BUFFER_COLLAPSE_FALLBACK_MS = 450

/** Expand streaming gesture buffer instantly (no expand animation). */
export const expandGestureBuffer = (listContainer: HTMLElement) => {
  listContainer.style.setProperty("transition", "none")
  listContainer.style.setProperty("--gesture-buffer", GESTURE_BUFFER_VALUE)
  requestAnimationFrame(() => {
    listContainer.style.removeProperty("transition")
  })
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

  if (instant) {
    const collapseInstantly = () => {
      listContainer.style.setProperty("transition", "none")
      listContainer.style.setProperty("--gesture-buffer", "0px")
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

  listContainer.style.setProperty("--gesture-buffer", "0px")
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
