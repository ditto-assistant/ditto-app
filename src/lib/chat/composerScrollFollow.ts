import type { ComposerTextElement } from "@/lib/chat/composerField"

/** Distance from the bottom edge (px) still treated as "at the bottom". */
export const COMPOSER_SCROLL_BOTTOM_TOLERANCE_PX = 12

/**
 * Quiet window (ms) after both a user scroll-up and the prior dictation update
 * before newly spoken dictation resumes scroll-follow automatically.
 */
export const COMPOSER_SPEECH_RESUME_SILENCE_MS = 1500

export interface ComposerScrollFollowOptions {
  bottomTolerancePx?: number
  speechResumeSilenceMs?: number
  now?: () => number
  onScrollTopWritten?: (scrollTop: number) => void
}

export interface ComposerScrollFollowController {
  /** Whether the user deliberately scrolled away from the bottom. */
  isPausedByUser: () => boolean
  /** True when the element's content overflows its visible height. */
  isOverflowing: (element: HTMLElement) => boolean
  /** True when scrollTop is within the bottom tolerance. */
  isAtBottom: (element: HTMLElement) => boolean
  /** True when the collapsed caret sits at the very end of the field's text. */
  isCaretAtEnd: (element: ComposerTextElement) => boolean
  /**
   * Handle a scroll event on the composer text container. Detects deliberate
   * upward scrolls and clears the pause when the user returns to the bottom.
   */
  onScroll: (element: HTMLElement) => void
  /**
   * Handle user typing/input. Follows the bottom only when the caret is at the
   * end of the text and the user has not scrolled up.
   */
  onInput: (element: ComposerTextElement) => void
  /**
   * Resume following when the user explicitly starts speaking / dictating
   * again, and scroll to the bottom if the box already overflows.
   */
  onDictationStart: (element?: HTMLElement | null) => void
  /**
   * Handle an incoming dictation or wrap-up text update. Follows the bottom
   * unless the user scrolled up (in which case follow stays paused until they
   * return to the bottom or start speaking again after a quiet pause).
   */
  onDictationText: (
    element: HTMLElement | null | undefined,
    options?: { allowSilenceResume?: boolean }
  ) => void
  /**
   * Scroll to the bottom immediately (and once more on the next animation
   * frame after reflow) when overflowing and not paused by the user.
   * No-op when the content fits without overflowing (no layout jump).
   */
  followBottom: (element: HTMLElement | null | undefined) => void
  /**
   * Wrap a programmatic value write (e.g. TipTap `setContent`) so transient
   * DOM resets never flip the user-scroll state and a paused user's reading
   * offset stays pinned instead of snapping to top or bottom.
   */
  preserveScrollAcrossWrite: (
    element: HTMLElement | null | undefined,
    write: () => void
  ) => void
  /** Cancel pending frames and reset pause state (scope switch, clear, unmount). */
  reset: () => void
}

export function isComposerCaretAtEnd(element: ComposerTextElement): boolean {
  const start = element.selectionStart
  const end = element.selectionEnd
  if (start === null || end === null) return false
  const len = element.value.length
  return start === len && end === len
}

export function createComposerScrollFollow(
  options: ComposerScrollFollowOptions = {}
): ComposerScrollFollowController {
  const bottomTolerancePx =
    options.bottomTolerancePx ?? COMPOSER_SCROLL_BOTTOM_TOLERANCE_PX
  const speechResumeSilenceMs =
    options.speechResumeSilenceMs ?? COMPOSER_SPEECH_RESUME_SILENCE_MS
  const now = options.now ?? (() => Date.now())

  let pausedByUser = false
  let inProgrammaticWrite = false
  let lastProgrammaticScrollTop: number | null = null
  let lastUserScrollUpAt: number | null = null
  let lastDictationTextAt: number | null = null
  let scheduledFrameId: number | null = null

  const cancelScheduledFollow = () => {
    if (
      scheduledFrameId !== null &&
      typeof cancelAnimationFrame === "function"
    ) {
      cancelAnimationFrame(scheduledFrameId)
    }
    scheduledFrameId = null
  }

  const maxScrollOf = (element: HTMLElement): number =>
    Math.max(0, element.scrollHeight - element.clientHeight)

  const isOverflowing = (element: HTMLElement): boolean =>
    maxScrollOf(element) > 0

  const isAtBottom = (element: HTMLElement): boolean => {
    const maxScroll = maxScrollOf(element)
    return maxScroll - element.scrollTop <= bottomTolerancePx
  }

  const writeScrollTop = (element: HTMLElement, target: number): void => {
    const maxScroll = maxScrollOf(element)
    const clamped = Math.max(0, Math.min(maxScroll, target))
    if (element.scrollTop === clamped) {
      lastProgrammaticScrollTop = clamped
      return
    }
    inProgrammaticWrite = true
    try {
      element.scrollTop = clamped
      const applied = element.scrollTop
      lastProgrammaticScrollTop = applied
      options.onScrollTopWritten?.(applied)
    } finally {
      inProgrammaticWrite = false
    }
  }

  const scrollToBottomNow = (element: HTMLElement): boolean => {
    const maxScroll = maxScrollOf(element)
    if (maxScroll <= 0) {
      // Short prompt / non-overflowing box: never touch scrollTop or layout.
      pausedByUser = false
      lastProgrammaticScrollTop = null
      return false
    }
    writeScrollTop(element, maxScroll)
    return true
  }

  const scheduleFollow = (element: HTMLElement | null | undefined): void => {
    if (!element || !element.isConnected || pausedByUser) return
    scrollToBottomNow(element)
    cancelScheduledFollow()
    if (typeof requestAnimationFrame === "function") {
      scheduledFrameId = requestAnimationFrame(() => {
        scheduledFrameId = null
        if (pausedByUser || !element.isConnected) return
        scrollToBottomNow(element)
      })
    }
  }

  const onScroll = (element: HTMLElement): void => {
    if (inProgrammaticWrite) return
    const maxScroll = maxScrollOf(element)
    if (maxScroll <= bottomTolerancePx) {
      pausedByUser = false
      lastProgrammaticScrollTop = null
      return
    }
    const distanceFromBottom = maxScroll - element.scrollTop
    if (distanceFromBottom <= bottomTolerancePx) {
      pausedByUser = false
      if (
        lastProgrammaticScrollTop !== null &&
        Math.abs(element.scrollTop - lastProgrammaticScrollTop) <= 1
      ) {
        lastProgrammaticScrollTop = null
      }
      return
    }
    // Ignore a stale async scroll event emitted by our own previous
    // programmatic write before new content increased scrollHeight.
    if (
      lastProgrammaticScrollTop !== null &&
      element.scrollTop === lastProgrammaticScrollTop
    ) {
      lastProgrammaticScrollTop = null
      return
    }
    pausedByUser = true
    lastUserScrollUpAt = now()
    lastProgrammaticScrollTop = null
    cancelScheduledFollow()
  }

  const onInput = (element: ComposerTextElement): void => {
    if (!isComposerCaretAtEnd(element)) return
    if (pausedByUser) return
    scheduleFollow(element)
  }

  const onDictationStart = (element?: HTMLElement | null): void => {
    pausedByUser = false
    lastUserScrollUpAt = null
    lastDictationTextAt = null
    if (element && element.isConnected) {
      scheduleFollow(element)
    }
  }

  const onDictationText = (
    element: HTMLElement | null | undefined,
    opts?: { allowSilenceResume?: boolean }
  ): void => {
    const currentTime = now()
    if (pausedByUser) {
      const quietSinceScrollUp =
        lastUserScrollUpAt !== null &&
        currentTime - lastUserScrollUpAt >= speechResumeSilenceMs
      const quietSinceLastSpeech =
        lastDictationTextAt === null ||
        currentTime - lastDictationTextAt >= speechResumeSilenceMs
      lastDictationTextAt = currentTime
      if (
        opts?.allowSilenceResume &&
        quietSinceScrollUp &&
        quietSinceLastSpeech
      ) {
        pausedByUser = false
        lastUserScrollUpAt = null
        scheduleFollow(element)
      }
      return
    }
    lastDictationTextAt = currentTime
    scheduleFollow(element)
  }

  const preserveScrollAcrossWrite = (
    element: HTMLElement | null | undefined,
    write: () => void
  ): void => {
    if (!element) {
      write()
      return
    }
    const shouldPreserve = pausedByUser && maxScrollOf(element) > 0
    // scrollTop forces layout of the whole newly selected transcript.
    // A reset (including a scope switch) has no user offset to restore.
    const savedScrollTop = shouldPreserve ? element.scrollTop : 0
    inProgrammaticWrite = true
    try {
      write()
      if (shouldPreserve) {
        const clamped = Math.max(
          0,
          Math.min(savedScrollTop, maxScrollOf(element))
        )
        if (element.scrollTop !== clamped) {
          element.scrollTop = clamped
          lastProgrammaticScrollTop = element.scrollTop
          options.onScrollTopWritten?.(element.scrollTop)
        }
      }
    } finally {
      inProgrammaticWrite = false
    }
  }

  const reset = (): void => {
    cancelScheduledFollow()
    pausedByUser = false
    inProgrammaticWrite = false
    lastProgrammaticScrollTop = null
    lastUserScrollUpAt = null
    lastDictationTextAt = null
  }

  return {
    isPausedByUser: () => pausedByUser,
    isOverflowing,
    isAtBottom,
    isCaretAtEnd: isComposerCaretAtEnd,
    onScroll,
    onInput,
    onDictationStart,
    onDictationText,
    followBottom: scheduleFollow,
    preserveScrollAcrossWrite,
    reset,
  }
}
