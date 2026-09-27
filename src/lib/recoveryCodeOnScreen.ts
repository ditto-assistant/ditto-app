import { createSignal } from "solid-js"

/**
 * Whether a one-time vault recovery code is on screen right now, anywhere in
 * the app.
 *
 * The code exists nowhere else — the server keeps only a wrapping made from it
 * — so any in-app dismissal that unmounts it before the user has acknowledged
 * saving it throws the only copy away. The component showing a code holds this
 * for as long as it is mounted; generic close paths that do not know about the
 * code (the Settings surface's Escape hotkey) consult it and stand down.
 *
 * A counter rather than a boolean: two holders can overlap for a frame when one
 * handoff replaces another, and the first release must not clear the second.
 */
const [holders, setHolders] = createSignal(0)

export function recoveryCodeOnScreen(): boolean {
  return holders() > 0
}

/** Registers a code as on screen; call the returned function exactly once. */
export function holdRecoveryCodeOnScreen(): () => void {
  setHolders((n) => n + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    setHolders((n) => Math.max(0, n - 1))
  }
}
