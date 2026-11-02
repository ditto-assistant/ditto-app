import { createMemo, createSignal, onCleanup } from "solid-js"
interface Subscribable<T> {
  get(): T
  subscribe(listener: (value: T) => void): { unsubscribe(): void }
}

/** Bridge external stores without depending on the Solid 1 store adapter. */
export function useSelector<T, U>(
  store: Subscribable<T>,
  selector: (state: T) => U
): () => U {
  const [state, setState] = createSignal(
    { value: store.get() },
    { ownedWrite: true }
  )
  const subscription = store.subscribe((value) => {
    setState({ value })
  })
  onCleanup(() => subscription.unsubscribe())
  return createMemo(() => selector(state().value))
}

export { Store } from "@tanstack/store"
