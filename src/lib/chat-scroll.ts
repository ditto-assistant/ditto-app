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

interface ScrollChatFeedToBottomAfterLayoutOptions {
  frames?: number
  delaysMs?: number[]
  shouldContinue?: () => boolean
}

const INITIAL_BOTTOM_PIN_FRAMES = 6
const INITIAL_BOTTOM_PIN_DELAYS_MS = [50, 150, 320, 700]

/**
 * Initial thread opens can grow the scroll height across multiple browser
 * layout passes, especially in Safari. Keep pinning briefly, but let callers
 * cancel on user scroll intent so we do not fight an immediate manual scroll.
 */
export const scrollChatFeedToBottomAfterLayout = (
  containerOrSelector?: HTMLElement | string | null,
  options: ScrollChatFeedToBottomAfterLayoutOptions = {}
): (() => void) => {
  const container = resolveContainer(containerOrSelector)
  if (!container) return () => {}

  const frames = Math.max(0, options.frames ?? INITIAL_BOTTOM_PIN_FRAMES)
  const delaysMs = options.delaysMs ?? INITIAL_BOTTOM_PIN_DELAYS_MS
  const rafIds: number[] = []
  const timerIds: number[] = []
  let canceled = false
  let lastPinnedScrollTop: number | null = null
  let lastPinnedMaxScroll: number | null = null

  const run = () => {
    if (canceled) return
    if (options.shouldContinue?.() === false) {
      canceled = true
      return
    }
    if (!container.isConnected) {
      canceled = true
      return
    }
    const maxScroll = Math.max(
      0,
      container.scrollHeight - container.clientHeight
    )
    const wasMovedAfterPin =
      lastPinnedScrollTop !== null &&
      Math.abs(container.scrollTop - lastPinnedScrollTop) > 2
    const heightChangedAfterPin =
      lastPinnedMaxScroll === null ||
      Math.abs(maxScroll - lastPinnedMaxScroll) > 2
    if (wasMovedAfterPin && !heightChangedAfterPin) {
      canceled = true
      return
    }
    scrollChatFeedToBottom(container)
    lastPinnedScrollTop = container.scrollTop
    lastPinnedMaxScroll = maxScroll
  }

  const scheduleFrame = (remaining: number) => {
    if (remaining <= 0) return
    const rafId = requestAnimationFrame(() => {
      run()
      scheduleFrame(remaining - 1)
    })
    rafIds.push(rafId)
  }

  run()
  scheduleFrame(frames)
  for (const delay of delaysMs) {
    timerIds.push(window.setTimeout(run, delay))
  }

  return () => {
    canceled = true
    for (const rafId of rafIds) {
      cancelAnimationFrame(rafId)
    }
    for (const timerId of timerIds) {
      window.clearTimeout(timerId)
    }
  }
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
  const instant =
    options.instant === true ||
    hasExplicitReaderSnapshot ||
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
      !hasExplicitReaderSnapshot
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
