import { createMemo, createSignal, onCleanup } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type {
  MobileLongPressController,
  MobileLongPressOpen,
} from "@/lib/mobileLongPress"

function readOrder(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    if (Array.isArray(value))
      return value.filter((id) => typeof id === "string")
  } catch {
    /* Storage may be unavailable in private browsing. */
  }
  return []
}

export function createMobileAgentPins(options: {
  scope: () => string
  enabled: () => boolean
  others: () => ChatAgent[]
  press: MobileLongPressController
  save: (agent: ChatAgent, pinned: boolean) => Promise<unknown>
}) {
  const [revision, refresh] = createSignal(0)
  const order = createMemo(() => {
    revision()
    return options.enabled() ? readOrder(options.scope()) : []
  })
  const pinned = createMemo(() => {
    if (!options.enabled()) return []
    const positions = new Map(order().map((id, index) => [id, index]))
    const rank = (agent: ChatAgent) => positions.get(agent.id) ?? Infinity
    return options
      .others()
      .filter((a) => a.pinned)
      .sort((a, b) => rank(a) - rank(b))
  })
  const pending = new Set<string>()
  // Membership is server-owned. Keep a device preference for relative order,
  // retaining IDs from directory pages that haven't loaded yet.
  async function move(agent: ChatAgent, index: number | null) {
    const key = options.scope()
    if (!options.enabled() || agent.kind === "main" || pending.has(agent.id))
      return
    const ids = pinned()
      .map((a) => a.id)
      .filter((id) => id !== agent.id)
    const before = index === null ? undefined : ids[index]
    if (agent.pinned !== (index !== null)) {
      pending.add(agent.id)
      try {
        await options.save(agent, index !== null)
      } catch {
        return
      } finally {
        pending.delete(agent.id)
      }
    }
    const next = [...new Set([...readOrder(key), ...ids])].filter(
      (id) => id !== agent.id
    )
    if (index !== null)
      next.splice(before ? next.indexOf(before) : next.length, 0, agent.id)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      return
    }
    refresh((n) => n + 1)
  }

  const [drag, setDrag] = createSignal<{
    agent: ChatAgent
    x: number
    y: number
    index: number | null | undefined
  }>()
  let cancel: (() => void) | undefined
  onCleanup(() => cancel?.())
  // Register before touchstart. Let native scrolling win until the long
  // press fires, then prevent the browser cancelling the pointer stream.
  function bind(el: HTMLElement) {
    const block = (e: TouchEvent) => {
      if (cancel && e.cancelable) e.preventDefault()
    }
    el.addEventListener("touchmove", block, { passive: false })
    onCleanup(() => el.removeEventListener("touchmove", block))
  }
  function handlers(
    row: () => ChatAgent,
    open: MobileLongPressOpen,
    enabled: () => boolean
  ) {
    let pointer: number | undefined
    const press = options.press.rowHandlers(
      (trigger) => {
        if (
          pointer === undefined ||
          trigger instanceof MouseEvent ||
          !options.enabled() ||
          !trigger.returnFocusTo
        ) {
          open(trigger)
          return
        }
        // Keyboard input can clear the pending press during an active drag.
        const dragPointer = pointer
        const target = trigger.returnFocusTo
        const scroller = target.closest<HTMLElement>(".studio-sidebar-scroll")
        const grid = scroller?.querySelector<HTMLElement>(".home-pins")
        if (!grid || !scroller) {
          open(trigger)
          return
        }
        cancel?.()
        const scope = options.scope()
        const agent = row()
        const controller = new AbortController()
        const config = { capture: true, signal: controller.signal }
        let frame = 0
        let x = trigger.x,
          y = trigger.y
        function stop() {
          controller.abort()
          cancelAnimationFrame(frame)
          cancel = undefined
          target.removeAttribute("data-lifted")
          setDrag(undefined)
        }
        cancel = stop
        target.setAttribute("data-lifted", "")
        const valid = () =>
          target.isConnected &&
          options.enabled() &&
          scope === options.scope() &&
          row().id === agent.id
        const hit = () => {
          const area = scroller.getBoundingClientRect()
          if (
            x < area.left ||
            x > area.right ||
            y < area.top ||
            y > area.bottom
          )
            return undefined
          const box = grid.getBoundingClientRect()
          if (y > box.bottom) return null
          if (y < box.top) return undefined
          const tile = document
            .elementFromPoint(x, y)
            ?.closest<HTMLElement>("[data-pin-index]")
          return tile
            ? Math.max(0, Number(tile.dataset.pinIndex) - 1)
            : pinned().length
        }
        const update = () => {
          if (!valid()) {
            stop()
            return
          }
          const box = scroller.getBoundingClientRect()
          const speed =
            Math.max(0, y - box.bottom + 48) - Math.max(0, box.top + 48 - y)
          if (speed)
            scroller.scrollTop += Math.max(-14, Math.min(14, speed / 3))
          setDrag({ agent, x, y, index: hit() })
          frame = speed ? requestAnimationFrame(update) : 0
        }
        window.addEventListener(
          "pointermove",
          (e) => {
            if (e.pointerId !== dragPointer) return
            x = e.clientX
            y = e.clientY
            if (!drag() && Math.hypot(x - trigger.x, y - trigger.y) < 6) return
            cancelAnimationFrame(frame)
            update()
          },
          config
        )
        window.addEventListener(
          "pointerup",
          (e) => {
            if (e.pointerId !== dragPointer) return
            x = e.clientX
            y = e.clientY
            const moved = !!drag()
            const index = hit()
            stop()
            if (!valid()) return
            if (!moved) open(trigger)
            else if (index !== undefined && (index !== null || agent.pinned))
              void move(agent, index)
          },
          config
        )
        window.addEventListener("pointercancel", stop, config)
        window.addEventListener("pointerdown", stop, config)
        window.addEventListener("blur", stop, config)
        window.addEventListener(
          "keydown",
          (e) => {
            if (e.key === "Escape") stop()
          },
          config
        )
      },
      { enabled }
    )
    return {
      ...press,
      onKeyDown: (event: KeyboardEvent) => {
        pointer = undefined
        // Pin and Unpin can move focus to the new row before keyup.
        if (event.key === "Enter" && event.repeat) event.preventDefault()
        press.onKeyDown(event)
      },
      onPointerDown: (event: PointerEvent) => {
        pointer = event.pointerId
        press.onPointerDown(event)
      },
    }
  }
  return { pinned, handlers, drag, bind, move }
}
