import { flush } from "solid-js"

/**
 * Runs a mutation behind an optimistic cache write that paints immediately.
 *
 * solid-query v6 runs every `mutate()` as a Solid `action`, and writes made in
 * `onMutate` (or synchronously right before `mutate()`) join that action's
 * transition, so the optimistic update stays invisible until the server
 * answers. Applying the write in plain code and flushing before the action
 * starts commits it first. `onError` no longer receives the `onMutate`
 * context, so the rollback rides the closure returned by `apply`.
 *
 * @param apply Performs the optimistic cache writes and returns a rollback.
 * @param run Starts the mutation, e.g. `() => mutation.mutate(vars)`.
 */
export async function optimisticMutate<T>(
  apply: () => (() => void) | void,
  run: () => Promise<T>
): Promise<T> {
  const rollback = apply()
  flush()
  try {
    return await run()
  } catch (error) {
    rollback?.()
    throw error
  }
}
