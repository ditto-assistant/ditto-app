import { type HomePlacement, resolveHomePlacement } from "@/lib/homePlacement"

interface PlacementInput {
  agentId: string
  message: string
  kgID: string
}

/**
 * How long a prefetched answer is trusted. The chats a message could continue
 * change slowly, but a draft left open across a long pause is asked about
 * again rather than placed on a stale answer.
 */
const PREFETCH_MAX_AGE_MS = 30_000

/**
 * Shorter drafts are not worth asking about while the user is still typing:
 * the answer would be thrown away by the next few keystrokes.
 */
const HOME_PLACEMENT_PREFETCH_MIN_CHARS = 12

/**
 * Asks where a Home message belongs while the user is still typing it, so the
 * answer is already there when they send.
 *
 * Placement takes about a quarter of a second, and without this a send would
 * wait on it. `warm` starts the question for the current draft; `take` hands
 * back that same in-flight answer if the text has not changed, or asks afresh
 * if it has. Only one draft is remembered, and a taken answer is spent, so
 * nothing here can place a message by an answer given for different text.
 * A question for a draft that was superseded, went stale or was cleared is
 * aborted; a taken one is left to finish, since a send is waiting on it.
 */
export function createHomePlacementPrefetch(
  resolve: typeof resolveHomePlacement = resolveHomePlacement,
  now: () => number = Date.now
) {
  let entry: {
    key: string
    at: number
    answer: Promise<HomePlacement>
    controller: AbortController
  } | null = null

  const keyOf = (input: PlacementInput) =>
    `${input.agentId}\x00${input.kgID}\x00${input.message.trim()}`
  const fresh = (key: string) =>
    entry !== null &&
    entry.key === key &&
    now() - entry.at <= PREFETCH_MAX_AGE_MS
  const drop = () => {
    entry?.controller.abort()
    entry = null
  }

  return {
    warm(input: PlacementInput): void {
      if (input.message.trim().length < HOME_PLACEMENT_PREFETCH_MIN_CHARS) {
        // The draft was cut back below the threshold: the request started for
        // its longer form is for a message that no longer exists.
        drop()
        return
      }
      const key = keyOf(input)
      if (fresh(key)) return
      drop()
      const controller = new AbortController()
      entry = {
        key,
        at: now(),
        answer: resolve({ ...input, signal: controller.signal }),
        controller,
      }
    },
    take(input: PlacementInput): Promise<HomePlacement> {
      const key = keyOf(input)
      if (fresh(key)) {
        const answer = entry!.answer
        entry = null
        return answer
      }
      drop()
      return resolve(input)
    },
    clear(): void {
      drop()
    },
  }
}
