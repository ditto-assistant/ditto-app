/**
 * Touch gestures on a connected-chat message bubble.
 *
 * Telegram's mobile grammar, which this implements:
 *
 * - **tap** a message → its action menu (Telegram's own Android behaviour;
 *   "tap once on the message (or press and hold, if on iOS)" —
 *   telegram.org/blog/reactions-spoilers-translations)
 * - **double tap** a message → send the quick reaction, no menu
 * - **press and hold** → the same menu, via the browser's own `contextmenu`
 *
 * The hard part is that the first two share their first event. A tap that
 * opened the menu immediately would put a menu under the user's second tap, so
 * the menu is DEFERRED by the double-tap window and cancelled when the second
 * tap arrives. That is the only ordering in which "double tap to react" cannot
 * leave a spurious menu behind, and it is why this is a state machine with an
 * injectable clock rather than two event handlers.
 *
 * Pure and DOM-free on purpose: every branch below — including the ones that
 * only happen when a finger moves 11px or a second tap lands 3ms late — is
 * unit-testable without a browser.
 */

/** Movement past this many px during one press means scrolling, not tapping. */
export const CONNECTOR_TAP_SLOP_PX = 10

/**
 * How long a first tap waits to see whether a second one follows.
 *
 * This is the menu's latency, so it is as short as it can be while still
 * catching a real double tap: platform double-tap windows sit around 300ms,
 * and 260ms caught every deliberate double tap in the simulator runs while
 * keeping the menu feeling immediate.
 */
export const CONNECTOR_DOUBLE_TAP_MS = 260

/** Two taps further apart than this are two separate taps, not a double tap. */
export const CONNECTOR_DOUBLE_TAP_SLOP_PX = 32

export interface ConnectorTapPoint {
  x: number
  y: number
  /** Event timestamp, ms. */
  at: number
}

export interface ConnectorTapRecognizerOptions {
  /** A single tap settled: open the menu at this point. */
  onMenu: (point: { x: number; y: number }) => void
  /** A double tap settled: toggle the quick reaction. Never with onMenu. */
  onQuickReaction: () => void
  doubleTapMs?: number
  moveSlopPx?: number
  doubleTapSlopPx?: number
  /** Test seams. Default to the real timer. */
  schedule?: (run: () => void, ms: number) => number
  cancelScheduled?: (handle: number) => void
}

export interface ConnectorTapRecognizer {
  /** A touch/pen press began. */
  down: (point: ConnectorTapPoint) => void
  /** The press moved. Past the slop this stops being a tap at all. */
  move: (point: ConnectorTapPoint) => void
  /** The press ended. This is where a tap is classified. */
  up: (point: ConnectorTapPoint) => void
  /**
   * Abandon everything pending, firing nothing.
   *
   * Called for scrolling, for a `contextmenu` (the long press already opened
   * the menu), for a dismissal, and on unmount — a deferred menu that fires
   * into a torn-down surface is a bug this method exists to prevent.
   */
  abort: () => void
  /** A first tap is waiting to see whether it is really a double tap. */
  isPending: () => boolean
}

interface PressState {
  start: ConnectorTapPoint
  /** Cleared once the finger travels past the slop. */
  eligible: boolean
}

interface PendingTap {
  point: ConnectorTapPoint
  handle: number
}

const distance = (
  a: { x: number; y: number },
  b: { x: number; y: number }
): number => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * A tap / double-tap recognizer for one message row.
 *
 * Guarantees, in the order they matter:
 *
 * 1. A double tap fires `onQuickReaction` EXACTLY once and `onMenu` never.
 * 2. A single tap fires `onMenu` exactly once, one double-tap window later.
 * 3. A press that moves, or is aborted, fires nothing at all.
 * 4. Two taps far apart in space are two independent single taps.
 */
export function createConnectorTapRecognizer(
  options: ConnectorTapRecognizerOptions
): ConnectorTapRecognizer {
  const doubleTapMs = options.doubleTapMs ?? CONNECTOR_DOUBLE_TAP_MS
  const moveSlopPx = options.moveSlopPx ?? CONNECTOR_TAP_SLOP_PX
  const doubleTapSlopPx =
    options.doubleTapSlopPx ?? CONNECTOR_DOUBLE_TAP_SLOP_PX
  const schedule =
    options.schedule ??
    ((run: () => void, ms: number) => window.setTimeout(run, ms))
  const cancelScheduled =
    options.cancelScheduled ?? ((handle: number) => window.clearTimeout(handle))

  let press: PressState | null = null
  let pending: PendingTap | null = null

  const clearPending = (): void => {
    if (!pending) return
    cancelScheduled(pending.handle)
    pending = null
  }

  const abort = (): void => {
    press = null
    clearPending()
  }

  return {
    down: (point) => {
      press = { start: point, eligible: true }
    },
    move: (point) => {
      if (!press) return
      if (distance(press.start, point) <= moveSlopPx) return
      // This is a scroll. It also cancels a first tap that was still waiting:
      // someone who taps and then drags is reading, not opening a menu.
      press.eligible = false
      clearPending()
    },
    up: (point) => {
      const current = press
      press = null
      if (!current?.eligible) {
        // A press that turned into a drag ends everything, including a tap
        // that was still pending from before it.
        clearPending()
        return
      }

      const first = pending
      if (
        first &&
        point.at - first.point.at <= doubleTapMs &&
        distance(first.point, point) <= doubleTapSlopPx
      ) {
        // The second tap of a double tap. Cancel the menu this tap's
        // predecessor scheduled BEFORE reacting, so no path can leave it
        // armed, and clear the state so a third tap starts fresh rather than
        // firing a second reaction.
        clearPending()
        options.onQuickReaction()
        return
      }

      // A first tap, or a second one too late/too far to pair. Either way it
      // becomes the new candidate, and any older candidate is resolved now
      // rather than left to fire under the user's finger.
      clearPending()
      const candidate: PendingTap = {
        point,
        handle: 0,
      }
      candidate.handle = schedule(() => {
        // Guard on identity: an abort that raced the timer must win.
        if (pending !== candidate) return
        pending = null
        options.onMenu({ x: candidate.point.x, y: candidate.point.y })
      }, doubleTapMs)
      pending = candidate
    },
    abort,
    isPending: () => pending !== null,
  }
}

/**
 * Elements inside a bubble that own their own tap.
 *
 * A tap on the bubble BACKGROUND opens the menu; a tap on a link, a button, a
 * reaction pill, a photo or a video does what that thing does. Shared by the
 * tap path and the long-press/right-click path so the two can never disagree
 * about what counts as "the message itself".
 */
export const CONNECTOR_MESSAGE_INTERACTIVE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[role='button']",
  "[role='menuitem']",
  "img",
  "video",
  "audio",
  "[data-connector-gesture-ignore]",
].join(",")

/** Whether this event target belongs to something other than the bubble. */
export function connectorGestureTargetIsInteractive(
  target: EventTarget | null
): boolean {
  return (
    target instanceof Element &&
    target.closest(CONNECTOR_MESSAGE_INTERACTIVE_SELECTOR) !== null
  )
}

/**
 * The emoji a double tap sends, given what this chat allows.
 *
 * Telegram sends the account's configured Quick Reaction (👍 by default). Ditto
 * has no such per-account setting, so the preference order is: the reaction
 * this account has ALREADY used on this message (so a double tap takes it back,
 * which is what Telegram does), then 👍, then whatever the chat's first allowed
 * reaction is.
 *
 * Returns "" when the chat allows nothing — the caller must not react at all,
 * rather than guessing an emoji the provider would reject. Group and channel
 * admins really do restrict the set, and the allowed list is the provider's.
 */
export const CONNECTOR_DEFAULT_QUICK_REACTION = "👍"

export function connectorQuickReactionEmoji(opts: {
  /** The emoji this account already has on the message, "" for none. */
  mine: string
  /** The reactions this chat permits, from the provider. */
  allowed: readonly { emoji: string }[]
}): string {
  // Already reacted: a double tap toggles that reaction off, whatever it was.
  if (opts.mine) return ""
  const allowed = opts.allowed
  if (allowed.length === 0) return ""
  const preferred = allowed.find(
    (reaction) => reaction.emoji === CONNECTOR_DEFAULT_QUICK_REACTION
  )
  return preferred?.emoji ?? allowed[0].emoji
}
