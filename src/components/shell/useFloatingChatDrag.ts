import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js"
import {
  clampFloatingOffset,
  type FloatingOffset,
  keyboardFloatingOffset,
  loadFloatingOffset,
  passedDragThreshold,
  saveFloatingOffset,
} from "./floatingChatPosition"

const renderedOffset = (el: HTMLElement, name: string) => {
  const value = Number.parseFloat(el.style.getPropertyValue(name))
  return Number.isFinite(value) ? value : 0
}

type DragState = {
  pointerId: number
  startX: number
  startY: number
  origin: FloatingOffset
  moved: boolean
}

/**
 * Lets the person drag the shell's floating chat window by its header
 * (FB-151). The window keeps its CSS default position (bottom right) and is
 * moved by an offset exposed as `--floating-chat-x` / `--floating-chat-y`.
 *
 * A press that travels less than the drag threshold stays a click, so the
 * header keeps working as the minimize toggle.
 */
export function useFloatingChatDrag(options: {
  element: () => HTMLElement | undefined
  enabled: Accessor<boolean>
}) {
  // `current` is the source of truth for the handlers: Solid 2 commits signal
  // writes on flush, so two events in one tick would otherwise both read the
  // offset from before the first one. The signal only drives the style.
  let current = loadFloatingOffset()
  const [offset, setOffsetSignal] = createSignal<FloatingOffset>(current)
  const setOffset = (next: FloatingOffset) => {
    current = next
    setOffsetSignal(next)
  }
  const [dragging, setDragging] = createSignal(false)
  let drag: DragState | null = null
  let swallowClick = false

  const clampToViewport = (next: FloatingOffset): FloatingOffset => {
    const el = options.element()
    if (!el || typeof window === "undefined") return next
    // Layout box, not getBoundingClientRect: the open animation translates
    // the window, and that must not count toward how far it may move. For a
    // fixed element offsetLeft/offsetTop are relative to the viewport.
    const width = el.offsetWidth
    const height = el.offsetHeight
    if (width === 0 && height === 0) return next
    // The layout box includes the offset that is rendered now (which can lag
    // `current` until Solid flushes); take it out to get where the window
    // sits at its default spot.
    const left = el.offsetLeft - renderedOffset(el, "--floating-chat-x")
    const top = el.offsetTop - renderedOffset(el, "--floating-chat-y")
    const base = { left, top, right: left + width, bottom: top + height }
    const bounds = {
      left: 0,
      top: 0,
      right: document.documentElement.clientWidth || window.innerWidth,
      bottom: window.innerHeight,
    }
    return clampFloatingOffset(next, base, bounds)
  }

  const moveTo = (next: FloatingOffset, persist: boolean) => {
    const clamped = clampToViewport(next)
    setOffset(clamped)
    if (persist) saveFloatingOffset(clamped)
  }

  // Keep the window on screen when the viewport shrinks or the window
  // changes size (opening from the minimized pill grows it up and left).
  const reclamp = () => {
    if (drag || !untrack(options.enabled)) return
    const clamped = clampToViewport(current)
    if (clamped.x !== current.x || clamped.y !== current.y) setOffset(clamped)
  }
  if (typeof window !== "undefined") {
    window.addEventListener("resize", reclamp)
    onCleanup(() => window.removeEventListener("resize", reclamp))
  }
  onSettled(() => {
    const el = options.element()
    if (!el || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(reclamp)
    observer.observe(el)
    return () => observer.disconnect()
  })

  const onPointerDown = (event: PointerEvent) => {
    swallowClick = false
    if (!untrack(options.enabled) || event.button !== 0)
      return // Capture now: a fast drag leaves the small minimized pill before the
      // first move event, and those moves must still reach the header.
    ;(event.currentTarget as HTMLElement | null)?.setPointerCapture?.(
      event.pointerId
    )
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: current,
      moved: false,
    }
  }
  // The window can stop floating mid-drag (the artifact chat takes over, or
  // the native browser-chat window detaches). Drop the drag and put the
  // offset back, so a hidden mid-drag spot is never shown or saved.
  const cancelDrag = () => {
    if (!drag) return
    const origin = drag.origin
    drag = null
    setDragging(false)
    setOffset(origin)
  }
  createEffect(options.enabled, (enabled) => {
    if (!enabled) cancelDrag()
  })

  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (!untrack(options.enabled)) return cancelDrag()
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved) {
      if (!passedDragThreshold(dx, dy)) return
      drag.moved = true
      setDragging(true)
    }
    event.preventDefault()
    moveTo({ x: drag.origin.x + dx, y: drag.origin.y + dy }, false)
  }
  const endDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (!untrack(options.enabled)) return cancelDrag()
    const moved = drag.moved
    drag = null
    if (!moved) return
    // The click that follows this release ends a drag, not a toggle.
    // It fires in the same task as the release, so clear the flag after.
    swallowClick = event.type === "pointerup"
    if (swallowClick) setTimeout(() => (swallowClick = false), 0)
    setDragging(false)
    saveFloatingOffset(current)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!untrack(options.enabled)) return
    const next = keyboardFloatingOffset(current, event.key, event.shiftKey)
    if (!next) return
    event.preventDefault()
    moveTo(next, true)
  }

  return {
    dragging,
    /** Style vars for the floating window, or undefined when not floating. */
    style: () => {
      if (!options.enabled()) return undefined
      const { x, y } = offset()
      return {
        "--floating-chat-x": `${x}px`,
        "--floating-chat-y": `${y}px`,
      }
    },
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onKeyDown,
    },
    /** True when a click should be ignored because it ended a drag. */
    consumeClick: () => {
      const swallow = swallowClick
      swallowClick = false
      return swallow
    },
  }
}
