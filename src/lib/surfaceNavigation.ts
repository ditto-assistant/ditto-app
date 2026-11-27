import { type Accessor, createSignal } from "solid-js"

/**
 * Counts explicit navigation commands: opening a chat, an agent, a surface
 * or Settings, including one that targets where you already are. The phone
 * home (DITTO-3169) steps aside on each, so a chat opened from a
 * notification, a live action or quick search comes forward instead of
 * opening hidden behind it.
 *
 * Deliberately not derived from the active thread or surface: those also
 * change by themselves (a deleted or unreadable chat falls back to Main, a
 * pending chat takes its saved id), and closing home on those would yank it
 * away from someone browsing it.
 *
 * One command announces once, when it actually navigates:
 * - commands nest (Workflows opens Settings; a coordinator command calls
 *   home's request helpers), and only the outermost one announces;
 * - a command a dirty editor defers announces when its approved intent
 *   replays, and never if the person cancels.
 */
const [requests, setRequests] = createSignal(0, { ownedWrite: true })

export const surfaceNavigationRequests: Accessor<number> = requests

let quiet = 0
let depth = 0
let deferredInCommand = false

/** Announce one navigation now, unless it belongs to an enclosing command. */
export function announceSurfaceNavigation(): void {
  if (quiet > 0 || depth > 0) return
  setRequests((count) => count + 1)
}

function runCommand<R>(run: () => R): R {
  const outermost = depth === 0
  if (outermost) deferredInCommand = false
  depth += 1
  // A command that throws never navigated, so it must not announce.
  let completed = false
  try {
    const result = run()
    completed = true
    return result
  } finally {
    depth -= 1
    if (outermost) {
      const deferred = deferredInCommand
      deferredInCommand = false
      if (completed && !deferred && quiet === 0)
        setRequests((count) => count + 1)
    }
  }
}

/** Wraps an explicit navigation command so it announces exactly once. */
export function navigationCommand<Args extends unknown[], R>(
  command: (...args: Args) => R
): (...args: Args) => R {
  return (...args: Args): R => runCommand(() => command(...args))
}

/**
 * Called by the leave guard when it defers an intent. Inside a command, the
 * command must not announce now; the returned intent replays as a command,
 * so the approved navigation announces once. Outside one, it is unchanged.
 */
export function carryNavigationCommand(intent: () => void): () => void {
  if (depth === 0) return intent
  deferredInCommand = true
  return () => runCommand(intent)
}

/**
 * Runs a surface change that mirrors state rather than answering a command
 * (URL syncing on first load and back/forward), so it does not announce.
 */
export function withoutAnnouncing<T>(run: () => T): T {
  quiet += 1
  try {
    return run()
  } finally {
    quiet -= 1
  }
}
