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

/**
 * How long a still finger must stay down before the press opens the menu.
 *
 * The row runs its own timer instead of waiting for the browser's
 * `contextmenu`: WebKit on iPhone (Safari and the home-screen app) never fires
 * `contextmenu` for a touch hold, so a hold there did nothing until release,
 * or lost the touch to native text selection. Shorter than the ~500ms iOS
 * text-selection delay so the menu wins wherever selection is still allowed,
 * and long enough that a deliberate tap (well under 300ms) never reaches it.
 */
export const CONNECTOR_LONG_PRESS_MS = 450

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
  /**
   * A deferred menu whose window elapsed while THIS press was on the glass.
   * The second press of a slow double tap starts inside the window and
   * releases past it, so the timer fires mid-press; the menu must wait for
   * the release rather than opening under the finger.
   */
  holdMenu?: PendingTap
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
      const held = current.holdMenu
      const paired = first
        ? held
          ? // The window elapsed while this press was down, so the release
            // time says nothing about pairing: a slow double tap starts
            // inside the window and releases past it. Pair on the press
            // START, which is when the finger actually came back.
            point.at - current.start.at <= doubleTapMs &&
            distance(first.point, current.start) <= doubleTapSlopPx
          : point.at - first.point.at <= doubleTapMs &&
            distance(first.point, point) <= doubleTapSlopPx
        : false
      if (paired) {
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
      if (held) {
        // This press did not pair with the tap whose menu was held: it is a
        // tap in its own right, and its deferral already elapsed while the
        // finger was down. Open now — arming a fresh window would put a
        // SECOND menu under a third tap, re-firing the haptic and jumping
        // the open menu to a new point.
        options.onMenu({ x: point.x, y: point.y })
        return
      }
      const candidate: PendingTap = {
        point,
        handle: 0,
      }
      candidate.handle = schedule(() => {
        // Guard on identity: an abort that raced the timer must win.
        if (pending !== candidate) return
        if (press) {
          // A finger is on the glass — the second press of a slow double
          // tap, or a long press that will resolve itself. Hold the menu
          // until the release rather than opening it under the finger.
          press.holdMenu = candidate
          return
        }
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
 * has no such per-account setting, so this picks 👍 when the chat allows it,
 * else the chat's first allowed reaction, and returns "" when the chat allows
 * nothing — the caller must not react at all, rather than guessing an emoji
 * the provider would reject. Group and channel admins really do restrict the
 * set, and the allowed list is the provider's.
 *
 * This function does NOT decide take-backs. Toggling off a reaction the
 * account already made is `quickReact`'s job in ConnectorChatSurface: it
 * checks `mine` itself and sends "" to remove. Wire a new caller through that
 * same check before trusting this helper alone, or a message the user already
 * reacted to gets a duplicate 👍 instead of a removal.
 */
export const CONNECTOR_DEFAULT_QUICK_REACTION = "👍"

export function connectorQuickReactionEmoji(opts: {
  /** The reactions this chat permits, from the provider. */
  allowed: readonly { emoji: string }[]
}): string {
  const allowed = opts.allowed
  if (allowed.length === 0) return ""
  const preferred = allowed.find(
    (reaction) => reaction.emoji === CONNECTOR_DEFAULT_QUICK_REACTION
  )
  return preferred?.emoji ?? allowed[0].emoji
}

/* ------------------------------------------------------------ swipe to reply
 * Telegram's other message gesture: drag a message LEFT and let go to reply
 * to it. Left, not right, for two reasons — it is what Telegram iOS does, and
 * a rightward drag from the screen edge belongs to the browser's Back gesture
 * and to the app drawer.
 *
 * It shares its first event with a tap and with a vertical scroll, so it only
 * commits to being a swipe once the finger has clearly travelled sideways; up
 * to then it fires nothing and the other two gestures are untouched. Like the
 * tap recognizer it is pure: the row applies the offset, this only decides.
 */

/** Sideways travel before the gesture claims the touch as a swipe. */
export const CONNECTOR_SWIPE_LOCK_PX = 12

/** Release at or past this much leftward travel replies. */
export const CONNECTOR_SWIPE_COMMIT_PX = 56

/** The row never follows the finger further than this. */
export const CONNECTOR_SWIPE_MAX_PX = 84

/**
 * A swipe must be this many times more horizontal than vertical at the moment
 * it locks. Below that the finger is scrolling on a slant, which is the
 * common case on a phone held in one hand.
 */
export const CONNECTOR_SWIPE_AXIS_RATIO = 1.5

export interface ConnectorSwipeRecognizerOptions {
  /**
   * The row should sit `offsetPx` to the left (0…CONNECTOR_SWIPE_MAX_PX, always
   * non-negative). `armed` is whether releasing now would reply.
   */
  onProgress: (offsetPx: number, armed: boolean) => void
  /** The swipe crossed the commit threshold, in either direction. */
  onArmedChange?: (armed: boolean) => void
  /** Released past the threshold: reply to this message. */
  onCommit: () => void
  /** The swipe ended, by any route. The row should spring back. */
  onEnd: () => void
}

export interface ConnectorSwipeRecognizer {
  down: (point: { x: number; y: number }) => void
  /** Returns true once this gesture owns the touch (the caller captures it). */
  move: (point: { x: number; y: number }) => boolean
  up: () => void
  /** Abandon the gesture, replying to nothing. */
  abort: () => void
  /** The finger has locked into a sideways swipe. */
  isSwiping: () => boolean
}

/**
 * How far the row follows a finger that has travelled `travelPx` to the left.
 * One-to-one up to the commit point, then resisted, then clamped — the
 * resistance is what tells the thumb it has gone far enough.
 */
export function connectorSwipeOffset(travelPx: number): number {
  if (travelPx <= 0) return 0
  if (travelPx <= CONNECTOR_SWIPE_COMMIT_PX) return travelPx
  const resisted =
    CONNECTOR_SWIPE_COMMIT_PX + (travelPx - CONNECTOR_SWIPE_COMMIT_PX) * 0.35
  return Math.min(resisted, CONNECTOR_SWIPE_MAX_PX)
}

/**
 * A swipe-left-to-reply recognizer for one message row.
 *
 * Guarantees:
 *
 * 1. Nothing fires until the finger locks sideways; a vertical or rightward
 *    drag rejects the press for good, so a scroll never turns into a swipe
 *    half way down the screen.
 * 2. `onCommit` fires at most once per press, only on release, and only while
 *    armed — dragging back under the threshold disarms it.
 * 3. Every locked swipe ends with exactly one `onEnd`, committed or not.
 */
export function createConnectorSwipeRecognizer(
  options: ConnectorSwipeRecognizerOptions
): ConnectorSwipeRecognizer {
  let start: { x: number; y: number } | null = null
  let state: "idle" | "tracking" | "swiping" | "rejected" = "idle"
  let armed = false

  const finish = (commit: boolean): void => {
    const wasSwiping = state === "swiping"
    const shouldCommit = commit && wasSwiping && armed
    start = null
    state = "idle"
    armed = false
    if (shouldCommit) options.onCommit()
    if (wasSwiping) options.onEnd()
  }

  return {
    down(point) {
      // A press that starts while another is live is a second finger.
      if (state !== "idle") return
      start = { x: point.x, y: point.y }
      state = "tracking"
    },
    move(point) {
      if (!start || state === "idle" || state === "rejected") return false
      const dx = point.x - start.x
      const dy = point.y - start.y
      if (state === "tracking") {
        const travelled = Math.max(Math.abs(dx), Math.abs(dy))
        if (travelled < CONNECTOR_SWIPE_LOCK_PX) return false
        const sideways =
          dx < 0 && Math.abs(dx) >= Math.abs(dy) * CONNECTOR_SWIPE_AXIS_RATIO
        if (!sideways) {
          state = "rejected"
          return false
        }
        state = "swiping"
      }
      const nowArmed = -dx >= CONNECTOR_SWIPE_COMMIT_PX
      if (nowArmed !== armed) {
        armed = nowArmed
        options.onArmedChange?.(armed)
      }
      options.onProgress(connectorSwipeOffset(-dx), armed)
      return true
    },
    up() {
      finish(true)
    },
    abort() {
      finish(false)
    },
    isSwiping: () => state === "swiping",
  }
}
