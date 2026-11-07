/**
 * How Settings uses browser history (DITTO-2472).
 *
 * A visit to Settings is ONE history entry, however many of its pages you
 * look at, and leaving it with the in-app Back (or Escape) pops that entry
 * rather than pushing the chat again. So:
 *
 * - browser/hardware Back from any Settings page returns to the chat (or
 *   page) Settings was opened from, never to an earlier Settings page;
 * - in-app Back followed by browser Back does not reopen Settings, which is
 *   the ping-pong that read as a loop when Settings and Customize were two
 *   places that each remembered the other.
 *
 * The entry Settings pushes carries the path it was opened from. Leaving pops
 * only when that is exactly where the app is going, so a stale or foreign
 * entry (a reload, a shared link, a different destination) falls back to an
 * ordinary push.
 */

/** Key on `history.state` naming the path a Settings entry was opened from. */
export const SETTINGS_RETURN_STATE_KEY = "dittoSettingsReturn"

export type SettingsHistoryState = { [SETTINGS_RETURN_STATE_KEY]: string }

export function isSettingsPath(path: string): boolean {
  return /^\/settings(?:[/?#]|$)/.test(path)
}

/** The return path recorded on a history entry's state, if any. */
export function settingsReturnFromState(state: unknown): string | undefined {
  if (!state || typeof state !== "object") return undefined
  const value = (state as Record<string, unknown>)[SETTINGS_RETURN_STATE_KEY]
  return typeof value === "string" && !isSettingsPath(value) ? value : undefined
}

/**
 * Whether two app paths name the same place. The recorded return path is the
 * raw location, while the exit is rebuilt through URLSearchParams, so the
 * same query can be encoded differently (`%20` vs `+`, param order).
 */
export function samePlace(a: string, b: string): boolean {
  const parse = (path: string) => {
    const url = new URL(path, "https://ditto.invalid")
    // An explicit ?graph=main is the same place as no graph (see graphOfPath).
    const graph = url.searchParams.get("graph")
    if (!graph || graph === "main") url.searchParams.delete("graph")
    url.searchParams.sort()
    return `${url.pathname}?${url.searchParams.toString()}${url.hash}`
  }
  return parse(a) === parse(b)
}

/** The Memory space a path is in (`?graph=`; absent or `main` is Main). */
export function graphOfPath(path: string): string {
  const graph = new URL(path, "https://ditto.invalid").searchParams.get("graph")
  return graph && graph !== "main" ? graph : "main"
}

/** History state for a Settings entry that returns to `returnPath`. */
export function settingsReturnState(
  returnPath: string | undefined
): SettingsHistoryState | undefined {
  return returnPath ? { [SETTINGS_RETURN_STATE_KEY]: returnPath } : undefined
}

export type SettingsHistoryStep =
  /** Pop the Settings entry; the previous entry is `desired`. */
  | { kind: "back" }
  | { kind: "navigate"; replace: boolean; state?: SettingsHistoryState }

/**
 * Plan the history write for a reflected view change from `current` to
 * `desired` (both path + search). `normalize` is true when the change only
 * canonicalizes an incoming URL, which always replaces.
 */
export function planSettingsHistoryStep(args: {
  current: string
  desired: string
  normalize: boolean
  entryState: unknown
}): SettingsHistoryStep {
  const fromSettings = isSettingsPath(args.current)
  const toSettings = isSettingsPath(args.desired)
  const returnPath = settingsReturnFromState(args.entryState)
  const keep = settingsReturnState(returnPath)

  // Moving between Settings pages rewrites the one Settings entry and keeps
  // where it returns to.
  if (fromSettings && toSettings)
    return { kind: "navigate", replace: true, state: keep }

  // Leaving Settings for the page it was opened from goes back to that entry.
  if (
    fromSettings &&
    !args.normalize &&
    returnPath !== undefined &&
    samePlace(returnPath, args.desired)
  )
    return { kind: "back" }

  // The Memory space changed while in Settings. Popping would land on the
  // old space's entry and switch back to it, and the switch may also have
  // moved the exit off the opener's thread, so write over the Settings entry
  // instead. Back then reaches the page Settings was opened from, never
  // Settings itself.
  if (
    fromSettings &&
    !toSettings &&
    !args.normalize &&
    returnPath !== undefined &&
    graphOfPath(returnPath) !== graphOfPath(args.desired)
  )
    return { kind: "navigate", replace: true }

  // Entering Settings remembers where from. A redirect into Settings (an old
  // /ai or /customize link) replaces the entry it landed on and so cannot
  // claim the entry below it.
  if (toSettings && !args.normalize)
    return {
      kind: "navigate",
      replace: false,
      state: { [SETTINGS_RETURN_STATE_KEY]: args.current },
    }

  return { kind: "navigate", replace: args.normalize }
}
