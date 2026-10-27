import { type Accessor, createEffect, createSignal, untrack } from "solid-js"

/**
 * Derive query-backed control state without subscribing an ancestor Suspense.
 * Even cached data can register an eager memo before Solid Query's resource
 * settles; later observer emissions then detach otherwise-mounted controls.
 * Effects track the actual data/key updates without that registration, including
 * writes with identical dataUpdatedAt values. This does not retain stale data:
 * the reader still defines its pending/error/empty behavior for every update.
 */
export function createQueryProjection<T>(read: Accessor<T>): Accessor<T> {
  const [value, setValue] = createSignal<T>(() => untrack(read), {
    equals: false,
  })
  createEffect(read, (next) => {
    setValue(() => next)
  })
  return value
}
