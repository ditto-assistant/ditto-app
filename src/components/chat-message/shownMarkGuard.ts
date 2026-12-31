import { createEffect } from "solid-js"
import type { ShownMark } from "@/api/chatToolApprovals"

/** A quick second click must not approve what the first one just uncovered. */
export const NOTICE_SETTLE_MS = 600

/**
 * Keeps an approval from going out for something the person has not looked at.
 *
 * A card can take over another tool or other arguments at any moment: another
 * window or a live update opens it again, and its row gets a new mark. The first
 * approval after that only leads to the notice; the next one counts. `key` names
 * the person and the card.
 */
export function createShownMarkGuard(
  key: () => string,
  mark: () => ShownMark | null
) {
  let of = ""
  let seen: string | undefined
  let since = Number.NEGATIVE_INFINITY
  const follow = (current: string, now: ShownMark | null) => {
    if (current !== of) {
      of = current
      seen = undefined
      since = Number.NEGATIVE_INFINITY
    }
    // What a card shows when it appears counts as seen.
    if (seen === undefined && now) seen = now
  }
  createEffect(
    () => [key(), mark()] as const,
    ([current, now]) => follow(current, now)
  )
  /** The notice about the card as it is now has just been shown. */
  const present = () => {
    of = key()
    seen = mark() || undefined
    since = performance.now()
  }
  return {
    present,
    /** Whether an approval may go out now. If not, show the notice. */
    ready: () => {
      follow(key(), mark())
      const now = mark()
      if (now && now !== seen) {
        present()
        return false
      }
      return performance.now() - since >= NOTICE_SETTLE_MS
    },
  }
}
