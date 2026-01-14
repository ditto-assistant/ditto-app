import { Component, createResource, JSX, Show } from "solid-js"

/**
 * LazyShow - Load a component lazily with Show for fallback handling.
 * Uses createResource to load the module and Show to display the fallback
 * until the module is loaded.
 */
export function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load)

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}
