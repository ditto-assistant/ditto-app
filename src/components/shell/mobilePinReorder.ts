import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { triggerGestureHaptic } from "@/lib/haptics"
import { findDropSlotIndex, type SlotRect } from "./chatAppsDrag"

/** How close to the scroller's edge a dragged pin starts scrolling it. */
const EDGE_SCROLL_PX = 48

interface PinDrag {
  id: string
  /** Pin ids in the order the grid shows while the finger is down. */
  order: string[]
  x: number
  y: number
}

/**
 * Reordering for the pinned agents on mobile home. It is a mode of its own,
 * entered from the pin's menu, so a drag never shares the press and hold that
 * opens that menu: outside the mode nothing drags, inside it nothing holds.
 */
export function createMobilePinReorder(options: {
  pinned: () => ChatAgent[]
  scope: () => string
  setOrder: (ids: string[]) => void
  onMoved: (agent: ChatAgent, position: number, total: number) => void
}) {
  const [requested, setRequested] = createSignal<string>()
  const active = createMemo(
    () => requested() === options.scope() && options.pinned().length > 1
  )
  const [drag, setDrag] = createSignal<PinDrag>()
  let grid: HTMLElement | undefined
  let cancelDrag: (() => void) | undefined
  onCleanup(() => cancelDrag?.())

  const start = () => setRequested(options.scope())
  const stop = () => {
    cancelDrag?.()
    setRequested(undefined)
  }

  createEffect(active, (on) => {
    if (!on) {
      cancelDrag?.()
      // Losing the last other pin ends the mode for good, not until it returns.
      setRequested(undefined)
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      if (cancelDrag) cancelDrag()
      else stop()
    }
    const onClick = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest("[data-pin-reorder]"))
        return
      stop()
    }
    window.addEventListener("keydown", onKeyDown, true)
    document.addEventListener("click", onClick, true)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      document.removeEventListener("click", onClick, true)
    }
  })

  const commit = (agent: ChatAgent, order: string[]) => {
    options.setOrder(order)
    options.onMoved(agent, order.indexOf(agent.id) + 1, order.length)
  }

  const moveTo = (ids: readonly string[], id: string, index: number) => {
    const next = ids.filter((other) => other !== id)
    next.splice(index, 0, id)
    return next
  }

  const beginDrag = (agent: ChatAgent, event: PointerEvent) => {
    if (!active() || !grid || !event.isPrimary || event.button > 0) return
    cancelDrag?.()
    const container = grid
    const scroller = container.closest<HTMLElement>(".studio-sidebar-scroll")
    const ids = options.pinned().map((pin) => pin.id)
    const from = ids.indexOf(agent.id)
    if (from === -1) return
    // Relative to the grid, so the slots stay right while the page scrolls.
    const origin = container.getBoundingClientRect()
    const slots: SlotRect[] = [
      ...container.querySelectorAll<HTMLElement>("[data-pin-id]"),
    ].map((tile) => {
      const rect = tile.getBoundingClientRect()
      return {
        left: rect.left - origin.left,
        right: rect.right - origin.left,
        top: rect.top - origin.top,
        bottom: rect.bottom - origin.top,
      }
    })
    const pointerId = event.pointerId
    const startX = event.clientX - origin.left
    const startY = event.clientY - origin.top
    let clientX = event.clientX
    let clientY = event.clientY
    let index = from
    let order = ids
    let frame = 0
    const controller = new AbortController()

    const update = () => {
      frame = 0
      let speed = 0
      if (scroller) {
        const area = scroller.getBoundingClientRect()
        speed =
          Math.max(0, clientY - area.bottom + EDGE_SCROLL_PX) -
          Math.max(0, area.top + EDGE_SCROLL_PX - clientY)
        if (speed) scroller.scrollTop += Math.max(-14, Math.min(14, speed / 3))
      }
      const box = container.getBoundingClientRect()
      const x = clientX - box.left
      const y = clientY - box.top
      const over = findDropSlotIndex(slots, x, y, index)
      if (over !== -1 && over !== index) {
        index = over
        order = moveTo(ids, agent.id, index)
        triggerGestureHaptic("selection")
      }
      // The tile already sits in its new slot. Shift it back under the finger.
      setDrag({
        id: agent.id,
        order,
        x: x - startX + slots[from].left - slots[index].left,
        y: y - startY + slots[from].top - slots[index].top,
      })
      if (speed) frame = requestAnimationFrame(update)
    }
    const end = () => {
      controller.abort()
      cancelAnimationFrame(frame)
      cancelDrag = undefined
      setDrag(undefined)
    }
    cancelDrag = end

    const listen = { capture: true, signal: controller.signal }
    window.addEventListener(
      "pointermove",
      (move) => {
        if (move.pointerId !== pointerId) return
        clientX = move.clientX
        clientY = move.clientY
        cancelAnimationFrame(frame)
        update()
      },
      listen
    )
    window.addEventListener(
      "pointerup",
      (up) => {
        if (up.pointerId !== pointerId) return
        end()
        // Another device can unpin an agent while the finger is down.
        const current = new Set(options.pinned().map((pin) => pin.id))
        if (index !== from && current.has(agent.id))
          commit(
            agent,
            order.filter((id) => current.has(id))
          )
      },
      listen
    )
    window.addEventListener(
      "pointercancel",
      (cancelled) => {
        if (cancelled.pointerId === pointerId) end()
      },
      listen
    )
    window.addEventListener("blur", end, listen)
    setDrag({ id: agent.id, order, x: 0, y: 0 })
    triggerGestureHaptic("selection")
  }

  /** Arrow keys move the focused pin. Returns whether the key was handled. */
  const nudge = (agent: ChatAgent, event: KeyboardEvent): boolean => {
    const delta =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : 0
    if (!delta) return false
    event.preventDefault()
    const ids = options.pinned().map((pin) => pin.id)
    const to = ids.indexOf(agent.id) + delta
    if (to >= 0 && to < ids.length) commit(agent, moveTo(ids, agent.id, to))
    return true
  }

  /** CSS for a tile while a pin is being dragged; the DOM order stays put. */
  const tileStyle = (id: string) => {
    const current = drag()
    if (!current) return undefined
    const lifted = current.id === id
    return {
      // Ditto keeps order 0, ahead of every pin.
      order: String(current.order.indexOf(id) + 1),
      transform: lifted
        ? `translate3d(${current.x}px, ${current.y}px, 0) scale(1.06)`
        : undefined,
    }
  }

  return {
    active,
    start,
    stop,
    beginDrag,
    nudge,
    tileStyle,
    isDragging: (id: string) => drag()?.id === id,
    bindGrid: (element: HTMLElement) => {
      grid = element
    },
  }
}
