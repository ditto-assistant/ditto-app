/**
 * The tap / double-tap state machine.
 *
 * These are the cases the task named as failures: a double tap that leaves a
 * spurious menu behind, a double tap that sends two reaction requests, and a
 * gesture that fights scrolling. Each is asserted on the ORDERING, with an
 * injected clock, so none of them depends on a real timer or a real browser.
 */

import { describe, expect, it, vi } from "vitest"
import {
  CONNECTOR_DOUBLE_TAP_MS,
  CONNECTOR_SWIPE_COMMIT_PX,
  CONNECTOR_SWIPE_LOCK_PX,
  CONNECTOR_SWIPE_MAX_PX,
  connectorGestureTargetIsInteractive,
  connectorQuickReactionEmoji,
  connectorSwipeOffset,
  createConnectorSwipeRecognizer,
  createConnectorTapRecognizer,
} from "./connectorMessageGestures"

/** A deterministic stand-in for setTimeout, driven by `advance`. */
function fakeScheduler() {
  let nextHandle = 1
  let now = 0
  const timers = new Map<number, { run: () => void; at: number }>()
  return {
    now: () => now,
    schedule: (run: () => void, ms: number) => {
      const handle = nextHandle++
      timers.set(handle, { run, at: now + ms })
      return handle
    },
    cancelScheduled: (handle: number) => {
      timers.delete(handle)
    },
    advance: (ms: number) => {
      now += ms
      for (const [handle, timer] of [...timers]) {
        if (timer.at > now) continue
        timers.delete(handle)
        timer.run()
      }
    },
    pendingTimers: () => timers.size,
  }
}

function setup() {
  const clock = fakeScheduler()
  const onMenu = vi.fn()
  const onQuickReaction = vi.fn()
  const recognizer = createConnectorTapRecognizer({
    onMenu,
    onQuickReaction,
    schedule: clock.schedule,
    cancelScheduled: clock.cancelScheduled,
  })
  /** One complete finger press at a point. */
  const tap = (x: number, y: number) => {
    const at = clock.now()
    recognizer.down({ x, y, at })
    recognizer.up({ x, y, at })
  }
  return { clock, onMenu, onQuickReaction, recognizer, tap }
}

describe("connector message tap recognizer", () => {
  it("opens the menu one double-tap window after a single tap", () => {
    const { clock, onMenu, onQuickReaction, tap } = setup()

    tap(120, 140)
    // Nothing yet: the menu must not appear under a second tap that may
    // still be coming.
    expect(onMenu).not.toHaveBeenCalled()

    clock.advance(CONNECTOR_DOUBLE_TAP_MS)
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(onMenu).toHaveBeenCalledWith({ x: 120, y: 140 })
    expect(onQuickReaction).not.toHaveBeenCalled()
  })

  it("reacts exactly once on a double tap and never opens the menu", () => {
    const { clock, onMenu, onQuickReaction, tap } = setup()

    tap(100, 100)
    clock.advance(80)
    tap(104, 103)

    expect(onQuickReaction).toHaveBeenCalledTimes(1)
    expect(onMenu).not.toHaveBeenCalled()

    // The spurious-menu regression: the first tap's deferred menu must be
    // cancelled, not merely outrun. Let every timer that could exist run.
    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
    expect(onQuickReaction).toHaveBeenCalledTimes(1)
  })

  it("treats a late second tap as two separate single taps", () => {
    const { clock, onMenu, onQuickReaction, tap } = setup()

    tap(100, 100)
    clock.advance(CONNECTOR_DOUBLE_TAP_MS + 10) // the first menu fires here
    expect(onMenu).toHaveBeenCalledTimes(1)

    tap(100, 100)
    clock.advance(CONNECTOR_DOUBLE_TAP_MS)
    expect(onMenu).toHaveBeenCalledTimes(2)
    expect(onQuickReaction).not.toHaveBeenCalled()
  })

  it("treats a second tap on a different message as a separate tap", () => {
    const { clock, onMenu, onQuickReaction, tap } = setup()

    tap(100, 100)
    clock.advance(60)
    tap(100, 400) // far away: a different bubble, not a double tap

    expect(onQuickReaction).not.toHaveBeenCalled()
    clock.advance(CONNECTOR_DOUBLE_TAP_MS)
    // Only the second tap survives to open a menu; the first was superseded
    // rather than left to fire under the user's finger.
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(onMenu).toHaveBeenCalledWith({ x: 100, y: 400 })
  })

  it("does not fight scrolling: a press that drags fires nothing", () => {
    const { clock, onMenu, onQuickReaction, recognizer } = setup()

    recognizer.down({ x: 100, y: 300, at: clock.now() })
    recognizer.move({ x: 102, y: 240, at: clock.now() }) // a flick upward
    recognizer.up({ x: 102, y: 240, at: clock.now() })

    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
    expect(onQuickReaction).not.toHaveBeenCalled()
  })

  it("cancels a pending menu when a later press turns into a scroll", () => {
    const { clock, onMenu, recognizer, tap } = setup()

    tap(100, 300)
    clock.advance(40)
    recognizer.down({ x: 100, y: 300, at: clock.now() })
    recognizer.move({ x: 100, y: 180, at: clock.now() })
    recognizer.up({ x: 100, y: 180, at: clock.now() })

    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
  })

  it("abort() cancels a pending menu and leaves no timer armed", () => {
    const { clock, onMenu, recognizer, tap } = setup()

    tap(100, 100)
    expect(recognizer.isPending()).toBe(true)
    // What a long-press `contextmenu`, a scroll, a dismissal or an unmount do.
    recognizer.abort()
    expect(recognizer.isPending()).toBe(false)
    expect(clock.pendingTimers()).toBe(0)

    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
  })

  it("a third tap starts a new menu rather than reacting again", () => {
    const { clock, onMenu, onQuickReaction, tap } = setup()

    tap(100, 100)
    clock.advance(60)
    tap(100, 100)
    expect(onQuickReaction).toHaveBeenCalledTimes(1)

    clock.advance(60)
    tap(100, 100)
    expect(onQuickReaction).toHaveBeenCalledTimes(1)
    clock.advance(CONNECTOR_DOUBLE_TAP_MS)
    expect(onMenu).toHaveBeenCalledTimes(1)
  })

  it("never reacts without a preceding tap", () => {
    const { clock, onQuickReaction, recognizer } = setup()
    recognizer.up({ x: 10, y: 10, at: clock.now() })
    clock.advance(5_000)
    expect(onQuickReaction).not.toHaveBeenCalled()
  })

  /**
   * A SLOW double tap: the second press starts just inside the window and
   * releases past it. The deferred menu must not open under the finger still
   * on the glass, and the release must still classify as the second tap.
   */
  it("holds a deferred menu while a finger is down, then reacts on release", () => {
    const { clock, onMenu, onQuickReaction, recognizer, tap } = setup()

    tap(100, 100) // first tap at t=0
    clock.advance(250) // inside the 260ms window
    recognizer.down({ x: 102, y: 101, at: clock.now() })
    clock.advance(60) // t=310: the window elapsed mid-press
    recognizer.up({ x: 102, y: 101, at: clock.now() })

    // Classified by press START (t=250, inside the window), not by release.
    expect(onQuickReaction).toHaveBeenCalledTimes(1)
    expect(onMenu).not.toHaveBeenCalled()

    // Nothing left armed: no menu may appear late, and no second reaction.
    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
    expect(onQuickReaction).toHaveBeenCalledTimes(1)
  })

  /**
   * A second press that does NOT pair with the held tap is its own tap, and
   * its deferral already elapsed while the finger was down. It must open one
   * menu now — not arm a second window that fires under a third tap.
   */
  it("opens one menu, immediately, when a held press does not pair", () => {
    const { clock, onMenu, onQuickReaction, recognizer, tap } = setup()

    tap(100, 100) // first tap at t=0
    clock.advance(250)
    recognizer.down({ x: 300, y: 400, at: clock.now() }) // far away
    clock.advance(60) // window elapses mid-press
    recognizer.up({ x: 300, y: 400, at: clock.now() })

    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(onMenu).toHaveBeenCalledWith({ x: 300, y: 400 })
    expect(onQuickReaction).not.toHaveBeenCalled()

    // Exactly one menu: nothing re-armed for a third tap to trigger.
    clock.advance(5_000)
    expect(onMenu).toHaveBeenCalledTimes(1)
  })

  it("a held press that becomes a scroll opens nothing", () => {
    const { clock, onMenu, onQuickReaction, recognizer, tap } = setup()

    tap(100, 300) // first tap
    clock.advance(250)
    recognizer.down({ x: 100, y: 300, at: clock.now() })
    recognizer.move({ x: 100, y: 180, at: clock.now() }) // drag
    recognizer.up({ x: 100, y: 180, at: clock.now() })

    clock.advance(5_000)
    expect(onMenu).not.toHaveBeenCalled()
    expect(onQuickReaction).not.toHaveBeenCalled()
  })
})

describe("connector gesture target exceptions", () => {
  const inside = (html: string, selector: string): EventTarget | null => {
    const host = document.createElement("div")
    host.innerHTML = html
    return host.querySelector(selector)
  }

  it.each([
    ['<a href="https://example.com">link</a>', "a"],
    ["<button>press</button>", "button"],
    ['<img alt="photo" />', "img"],
    ["<video></video>", "video"],
    ["<audio></audio>", "audio"],
    ['<button aria-pressed="true">👍 2</button>', "button"],
    ['<span data-connector-gesture-ignore="true">x</span>', "span"],
  ])("leaves %s to handle its own tap", (html, selector) => {
    expect(connectorGestureTargetIsInteractive(inside(html, selector))).toBe(
      true
    )
  })

  it("treats the bubble's own text as the message", () => {
    expect(
      connectorGestureTargetIsInteractive(
        inside("<div class='connector-bubble'><p>hello</p></div>", "p")
      )
    ).toBe(false)
  })
})

describe("quick reaction choice", () => {
  const allowed = [{ emoji: "👍" }, { emoji: "❤️" }, { emoji: "🔥" }]

  it("sends 👍 when the chat allows it", () => {
    expect(connectorQuickReactionEmoji({ allowed })).toBe("👍")
  })

  // The former "toggles off whatever this account already reacted with" test
  // is deliberately gone. It exercised a `mine` branch that no caller could
  // reach — `quickReact` computes the existing reaction itself, handles the
  // removal, and returns before calling this helper — so the test would have
  // stayed green if the real remove path regressed. The removal direction is
  // covered where it actually lives, in the surface tests.

  it("falls back to the first allowed reaction when 👍 is restricted", () => {
    expect(
      connectorQuickReactionEmoji({
        allowed: [{ emoji: "🎉" }, { emoji: "😂" }],
      })
    ).toBe("🎉")
  })

  it("reacts with nothing when the chat allows no reactions", () => {
    // Admins can disable reactions outright (chatReactionsNone). Guessing an
    // emoji here would post something the provider rejects.
    expect(connectorQuickReactionEmoji({ allowed: [] })).toBe("")
  })
})

/**
 * Swipe left to reply.
 *
 * The failures worth pinning are the ones a user feels: a slanted scroll that
 * turns into a reply, a swipe the user backed out of that replies anyway, and
 * a row left stranded off to the side because the end was never signalled.
 */
describe("createConnectorSwipeRecognizer", () => {
  const setup = () => {
    const onProgress = vi.fn()
    const onArmedChange = vi.fn()
    const onCommit = vi.fn()
    const onEnd = vi.fn()
    const swipe = createConnectorSwipeRecognizer({
      onProgress,
      onArmedChange,
      onCommit,
      onEnd,
    })
    return { swipe, onProgress, onArmedChange, onCommit, onEnd }
  }

  it("replies when released past the commit point", () => {
    const { swipe, onCommit, onEnd, onArmedChange } = setup()
    swipe.down({ x: 300, y: 400 })
    expect(swipe.move({ x: 300 - CONNECTOR_SWIPE_LOCK_PX, y: 401 })).toBe(true)
    expect(swipe.isSwiping()).toBe(true)
    swipe.move({ x: 300 - CONNECTOR_SWIPE_COMMIT_PX, y: 402 })
    expect(onArmedChange).toHaveBeenLastCalledWith(true)
    expect(onCommit).not.toHaveBeenCalled()
    swipe.up()
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(swipe.isSwiping()).toBe(false)
  })

  it("does not reply when released short of the commit point", () => {
    const { swipe, onCommit, onEnd } = setup()
    swipe.down({ x: 300, y: 400 })
    swipe.move({ x: 300 - (CONNECTOR_SWIPE_COMMIT_PX - 1), y: 400 })
    swipe.up()
    expect(onCommit).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it("disarms when the finger is dragged back before release", () => {
    const { swipe, onCommit, onArmedChange } = setup()
    swipe.down({ x: 300, y: 400 })
    swipe.move({ x: 300 - CONNECTOR_SWIPE_COMMIT_PX - 20, y: 400 })
    swipe.move({ x: 300 - 20, y: 400 })
    expect(onArmedChange.mock.calls.map(([armed]) => armed)).toEqual([
      true,
      false,
    ])
    swipe.up()
    expect(onCommit).not.toHaveBeenCalled()
  })

  it("rejects a vertical scroll for the rest of the press", () => {
    const { swipe, onProgress, onCommit, onEnd } = setup()
    swipe.down({ x: 300, y: 400 })
    expect(swipe.move({ x: 298, y: 430 })).toBe(false)
    // Later sideways travel in the same press must not revive it.
    expect(swipe.move({ x: 200, y: 432 })).toBe(false)
    swipe.up()
    expect(onProgress).not.toHaveBeenCalled()
    expect(onCommit).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it("rejects a slanted scroll that is not clearly sideways", () => {
    const { swipe, onProgress } = setup()
    swipe.down({ x: 300, y: 400 })
    // 20px left, 16px down: under the axis ratio.
    expect(swipe.move({ x: 280, y: 416 })).toBe(false)
    expect(onProgress).not.toHaveBeenCalled()
  })

  it("rejects a rightward drag (Back gesture / app drawer territory)", () => {
    const { swipe, onProgress } = setup()
    swipe.down({ x: 100, y: 400 })
    expect(swipe.move({ x: 180, y: 400 })).toBe(false)
    expect(swipe.move({ x: 20, y: 400 })).toBe(false)
    expect(onProgress).not.toHaveBeenCalled()
  })

  it("fires nothing below the lock distance, so a tap stays a tap", () => {
    const { swipe, onProgress, onEnd } = setup()
    swipe.down({ x: 300, y: 400 })
    expect(swipe.move({ x: 300 - (CONNECTOR_SWIPE_LOCK_PX - 1), y: 400 })).toBe(
      false
    )
    swipe.up()
    expect(onProgress).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it("ends without replying when aborted while armed", () => {
    const { swipe, onCommit, onEnd } = setup()
    swipe.down({ x: 300, y: 400 })
    swipe.move({ x: 300 - CONNECTOR_SWIPE_COMMIT_PX - 10, y: 400 })
    swipe.abort()
    expect(onCommit).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledTimes(1)
    // And a stray release afterwards is inert.
    swipe.up()
    expect(onCommit).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it("ignores a second press while one is live", () => {
    const { swipe, onCommit } = setup()
    swipe.down({ x: 300, y: 400 })
    swipe.down({ x: 40, y: 400 })
    // Measured from the FIRST press: 60px left of 300, not right of 40.
    swipe.move({ x: 240, y: 400 })
    swipe.up()
    expect(onCommit).toHaveBeenCalledTimes(1)
  })

  it("follows one-to-one, then resists, then clamps", () => {
    expect(connectorSwipeOffset(-5)).toBe(0)
    expect(connectorSwipeOffset(30)).toBe(30)
    expect(connectorSwipeOffset(CONNECTOR_SWIPE_COMMIT_PX)).toBe(
      CONNECTOR_SWIPE_COMMIT_PX
    )
    const past = connectorSwipeOffset(CONNECTOR_SWIPE_COMMIT_PX + 40)
    expect(past).toBeGreaterThan(CONNECTOR_SWIPE_COMMIT_PX)
    expect(past).toBeLessThan(CONNECTOR_SWIPE_COMMIT_PX + 40)
    expect(connectorSwipeOffset(5000)).toBe(CONNECTOR_SWIPE_MAX_PX)
  })
})
