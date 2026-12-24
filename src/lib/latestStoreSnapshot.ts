import { latest } from "solid-js"

/**
 * A plain copy of a store value as its latest write, including writes a
 * pending transition is still holding back from the screen.
 *
 * While an async read is pending, Solid stages store writes that a view
 * reading both the store and that read depends on. A plain read (and
 * `snapshot`, even inside `latest`) returns the last committed value until
 * the read lands. Code that hands store state to something outside Solid —
 * a query cache row, a request — must copy what was written, or it persists
 * a stale value. Observed in DITTO-2041: frames replayed after a socket
 * reconnect landed during a pending read, and stream.done finalized the
 * reply from the text committed before the drop.
 *
 * Reads every property inside `latest`; arrays and plain objects are copied,
 * anything else (dates, class instances) is returned as is.
 */
export function latestStoreSnapshot<T>(read: () => T): T {
  return latest(() => copyLatest(read()))
}

function copyLatest<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyLatest) as T
  if (!value || typeof value !== "object") return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    copy[key] = copyLatest((value as Record<string, unknown>)[key])
  }
  return copy as T
}
