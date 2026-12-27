import { createSignal, onCleanup, onSettled, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { whenIdle } from "@/lib/whenIdle"

/**
 * Opens a long list by drawing only the rows that fit the screen. The others
 * hold their place until they come near the scroller's view, or until the
 * browser is idle, one per idle period. Rows are never removed again, so find
 * in page, Tab and screen readers still reach the whole list, and an open menu
 * or a focused row survives scrolling.
 */
export function createDeferredRows(options: {
  scroller: () => HTMLElement | undefined
  /** A typical row's height in px: the space a waiting row holds. */
  rowHeight: number
}) {
  const waiting = new Map<Element, () => void>()
  let observer: IntersectionObserver | undefined
  let filling = false

  const draw = (row: Element) => {
    const show = waiting.get(row)
    waiting.delete(row)
    observer?.unobserve(row)
    show?.()
  }
  const fill = () => {
    filling = true
    whenIdle(() => {
      const [next] = waiting.keys()
      if (next) draw(next)
      if (waiting.size > 0) fill()
      else filling = false
    })
  }
  const wait = (row: Element, show: () => void) => {
    waiting.set(row, show)
    const root = options.scroller() ?? null
    if (observer?.root !== root) {
      observer?.disconnect()
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries)
            if (entry.isIntersecting) draw(entry.target)
        },
        { root, rootMargin: "100% 0px" }
      )
    }
    observer.observe(row)
    if (!filling) fill()
    return () => {
      waiting.delete(row)
      observer?.unobserve(row)
    }
  }
  onCleanup(() => {
    waiting.clear()
    observer?.disconnect()
  })

  const fitsScreen = (index: number) =>
    typeof IntersectionObserver === "undefined" ||
    index * options.rowHeight < window.innerHeight

  return function DeferredRow(props: { index: number; children: JSX.Element }) {
    const [drawn, setDrawn] = createSignal(
      untrack(() => fitsScreen(props.index))
    )
    let place: HTMLDivElement | undefined
    onSettled(() => {
      if (place) return wait(place, () => setDrawn(true))
    })
    return (
      <Show
        when={drawn()}
        fallback={
          <div
            ref={(el) => (place = el)}
            style={{ height: `${options.rowHeight}px`, "flex-shrink": 0 }}
          />
        }
      >
        {props.children}
      </Show>
    )
  }
}
