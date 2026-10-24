/**
 * Out-of-band composer submits — a voice prompt from Live Mode, "Send
 * feedback" on an error — swap the person's draft aside, send their own
 * text, and put the draft back. Run two at once and the second reaches the
 * composer mid-submit and is refused; run one while a reply is still
 * streaming and the composer's busy guard drops it. So they queue: one at a
 * time, each waiting for the composer to be free before it swaps the draft.
 */

/** Long enough for a streaming reply to finish, within the 80s claim limit. */
export const ASIDE_BUSY_WAIT_MS = 60_000
export const ASIDE_BUSY_POLL_MS = 150

export function createAsideQueue(options: {
  /** True while the composer would refuse a submit (in flight, responding). */
  isBusy: () => boolean
  maxWaitMs?: number
  pollMs?: number
}): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()

  const waitUntilFree = async (): Promise<void> => {
    const deadline = Date.now() + (options.maxWaitMs ?? ASIDE_BUSY_WAIT_MS)
    while (options.isBusy() && Date.now() < deadline) {
      await new Promise((resolve) =>
        setTimeout(resolve, options.pollMs ?? ASIDE_BUSY_POLL_MS)
      )
    }
  }

  return <T>(task: () => Promise<T>): Promise<T> => {
    // Past the wait the task still runs: the composer's own receipt then
    // says why it could not send, rather than the request vanishing.
    const run = tail.then(async () => {
      await waitUntilFree()
      return task()
    })
    tail = run.catch(() => undefined)
    return run
  }
}

/**
 * The composer text once an aside finishes. The aside put `placed` in the
 * composer (a successful submit then clears it); anything else there now was
 * typed while it submitted. Restore the stashed draft and keep that typing.
 */
export function restoreAsideText(
  draft: string,
  placed: string,
  current: string
): string {
  const typed =
    placed && current.startsWith(placed)
      ? current.slice(placed.length)
      : current
  if (!typed) return draft
  if (!draft) return typed
  const joiner = /\s$/.test(draft) || /^\s/.test(typed) ? "" : " "
  return `${draft}${joiner}${typed}`
}

/**
 * Attachments once an aside finishes: the aside cleared the list, so anything
 * there now was added while it submitted. Keep both, stashed ones first.
 */
export function restoreAsideList<T>(
  stashed: readonly T[],
  current: readonly T[]
): T[] {
  return [...stashed, ...current.filter((item) => !stashed.includes(item))]
}
