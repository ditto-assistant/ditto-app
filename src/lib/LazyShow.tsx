import { Component, createResource, JSX, Show, Suspense } from "solid-js"

const lazyModuleCache = new Map<string, { default: Component }>()

/**
 * LazyShow - Load a component lazily with Suspense for fallback handling.
 * Uses createResource to load the module and Suspense to display the fallback
 * until the module is loaded.
 *
 * Suspense is used instead of Show alone because createResource will trigger
 * the nearest parent Suspense boundary. Without our own boundary, it would
 * bubble up to the route-level Suspense and replace the entire app with a
 * spinner, causing scroll positions to be lost.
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
    <Suspense fallback={props.fallback}>
      <Show when={mod()}>{(m) => props.children(m().default)}</Show>
    </Suspense>
  )
}
