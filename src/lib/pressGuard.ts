import { createSignal, flush } from "solid-js"

/**
 * Keeps a second press from repeating an action that is still under way, one
 * key per thing acted on (a row's id).
 *
 * A mutation's `isPending` turns true a moment after the press, so on its own
 * it lets both clicks of a double-click through. `take` answers at once;
 * `held` is for showing the press on the button. Take the key before starting
 * the mutation: what is written along with its start shows only at its end.
 */
export function createPressGuard() {
  const taken = new Set<string>()
  const [shown, setShown] = createSignal<ReadonlySet<string>>(new Set<string>())
  const show = () => setShown(() => new Set(taken))
  return {
    /** False when the key is already held: leave the press alone. */
    take(key: string): boolean {
      if (taken.has(key)) return false
      taken.add(key)
      show()
      // Before the mutation that follows holds this write back with its own.
      flush()
      return true
    },
    release(key: string) {
      if (taken.delete(key)) show()
    },
    held: (key: string) => shown().has(key),
  }
}
