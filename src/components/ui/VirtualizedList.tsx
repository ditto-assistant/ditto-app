import { createMemo, createSignal, For, onCleanup, onMount } from "solid-js"
import type { JSX } from "solid-js"

interface VirtualizedListProps<T> {
  items: T[]
  itemHeight: number
  renderItem: (item: T, index: number) => JSX.Element
  overscan?: number
  class?: string
  "data-scroll-reset-guard"?: boolean
  onScroll?: (event: Event) => void
}

/**
 * A virtualized list component that only renders visible items.
 * This improves performance when dealing with large lists by only rendering
 * items that are currently in the viewport plus a small overscan buffer.
 */
export function VirtualizedList<T>(props: VirtualizedListProps<T>) {
  const overscan = () => props.overscan ?? 5
  const [containerRef, setContainerRef] = createSignal<HTMLDivElement>()
  const [scrollTop, setScrollTop] = createSignal(0)
  const [containerHeight, setContainerHeight] = createSignal(0)

  const totalHeight = createMemo(() => props.items.length * props.itemHeight)

  const visibleRange = createMemo(() => {
    const startIndex = Math.max(
      0,
      Math.floor(scrollTop() / props.itemHeight) - overscan()
    )
    const endIndex = Math.min(
      props.items.length - 1,
      Math.ceil((scrollTop() + containerHeight()) / props.itemHeight) +
        overscan()
    )
    return { startIndex, endIndex }
  })

  const visibleItems = createMemo(() => {
    const { startIndex, endIndex } = visibleRange()
    return props.items.slice(startIndex, endIndex + 1).map((item, index) => ({
      item,
      index: startIndex + index,
    }))
  })

  const offsetY = createMemo(() => visibleRange().startIndex * props.itemHeight)

  const handleScroll = (e: Event) => {
    const target = e.target as HTMLDivElement
    setScrollTop(target.scrollTop)
    props.onScroll?.(e)
  }

  onMount(() => {
    const container = containerRef()
    if (!container) return

    setContainerHeight(container.clientHeight)

    if (typeof ResizeObserver === "undefined") return

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerHeight(entry.contentRect.height)
      }
    })
    resizeObserver.observe(container)

    onCleanup(() => {
      resizeObserver.disconnect()
    })
  })

  return (
    <div
      ref={setContainerRef}
      class={props.class}
      data-scroll-reset-guard={
        props["data-scroll-reset-guard"] ? "" : undefined
      }
      style={{
        overflow: "auto",
        position: "relative",
      }}
      onScroll={handleScroll}
    >
      <div
        style={{
          height: `${totalHeight()}px`,
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${offsetY()}px)`,
          }}
        >
          <For each={visibleItems()}>
            {({ item, index }) => (
              <div style={{ height: `${props.itemHeight}px` }}>
                {props.renderItem(item, index)}
              </div>
            )}
          </For>
        </div>
      </div>
    </div>
  )
}
