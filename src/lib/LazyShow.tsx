import { Component, createResource, JSX, Show } from "solid-js"

const lazyModuleCache = new Map<string, { default: Component }>()

/**
 * LazyShow - Load a component lazily with Show for fallback handling.
 * Uses createResource to load the module and Show to display the fallback
 * until the module is loaded.
 */
export function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
  cacheKey?: string
}) {
  const cachedModule = () =>
    props.cacheKey
      ? (lazyModuleCache.get(props.cacheKey) as { default: T } | undefined)
      : undefined
  const [mod] = createResource(
    async () => {
      const cached = cachedModule()
      if (cached) return cached

      const loaded = await props.load()
      if (props.cacheKey) {
        lazyModuleCache.set(props.cacheKey, loaded)
      }
      return loaded
    },
    { initialValue: cachedModule() }
  )

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}
