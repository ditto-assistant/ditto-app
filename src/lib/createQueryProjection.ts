import {
  type Accessor,
  createEffect,
  createSignal,
  deep,
  snapshot,
  untrack,
} from "solid-js"

function snapshotObject<T>(value: T): T {
  if (value === null || typeof value !== "object") return value
  return snapshot(value)
}

/**
 * Derive query-backed control state without subscribing an ancestor Suspense.
 * Even cached data can register an eager memo before Solid Query's resource
 * settles; later observer emissions then detach otherwise-mounted controls.
 * Effects track the actual data/key updates without that registration, including
 * writes with identical dataUpdatedAt values. Returned objects are snapshotted
 * so callers never retain a live Solid Query projection proxy. This does not
 * retain stale data: the reader still defines its pending/error/empty behavior
 * for every update.
 */
export function createQueryProjection<T>(read: Accessor<T>): Accessor<T> {
  const [value, setValue] = createSignal<T>(
    () => untrack(() => snapshotObject(read())),
    {
      equals: false,
    }
  )
  createEffect(
    () => {
      const next = read()
      if (next === null || typeof next !== "object") return next
      return snapshot(deep(next))
    },
    (next) => {
      setValue(() => next)
    }
  )
  return value
}
