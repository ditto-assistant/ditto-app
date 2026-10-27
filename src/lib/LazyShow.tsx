import { Component, createMemo, Loading, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

const lazyModuleCache = new Map<string, { default: Component }>()

/**
 * LazyShow - Load a component lazily with Loading for fallback handling.
 * Uses createMemo to load the module and Loading to display the fallback
 * until the module is loaded.
 *
 * Loading is used instead of Show alone because createMemo will trigger
 * the nearest parent Loading boundary. Without our own boundary, it would
 * bubble up to the route-level Loading and replace the entire app with a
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
  const mod = createMemo(() => {
    const cached = cachedModule()
    if (cached) return cached

    const cacheKey = props.cacheKey
    return props.load().then((loaded) => {
      if (cacheKey) lazyModuleCache.set(cacheKey, loaded)
      return loaded
    })
  })

  return (
    <Loading fallback={props.fallback}>
      <Show when={mod()}>{(m) => props.children(m().default)}</Show>
    </Loading>
  )
}
