import { createMemo, createSignal } from "solid-js"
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
  async function setPinned(agent: ChatAgent, pin: boolean) {
    const key = options.scope()
    if (!options.enabled() || agent.kind === "main" || pending.has(agent.id))
      return
    const ids = pinned()
      .map((a) => a.id)
      .filter((id) => id !== agent.id)
    if (agent.pinned !== pin) {
      pending.add(agent.id)
      try {
        await options.save(agent, pin)
      } catch {
        return
      } finally {
        pending.delete(agent.id)
      }
    }
    // A newly pinned agent goes last.
    const next = [...new Set([...readOrder(key), ...ids])].filter(
      (id) => id !== agent.id
    )
    if (pin) next.push(agent.id)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      return
    }
    refresh((n) => n + 1)
  }

  function setOrder(ids: string[]) {
    const key = options.scope()
    const moved = new Set(ids)
    const slots = ids.values()
    // Refill only the slots of the pins on screen. IDs that haven't loaded yet
    // keep theirs.
    const next = [...new Set([...readOrder(key), ...ids])].map((id) =>
      moved.has(id) ? slots.next().value! : id
    )
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      return
    }
    refresh((n) => n + 1)
  }

  // Pressing and holding a row only opens its menu. Dragging used to share that
  // gesture, so a finger that moved during the hold lost the menu.
  function handlers(open: MobileLongPressOpen, enabled: () => boolean) {
    const press = options.press.rowHandlers(open, {
      enabled,
      desktopShiftF10: true,
    })
    return {
      ...press,
      onKeyDown: (event: KeyboardEvent) => {
        // Pin and Unpin can move focus to the new row before keyup.
        if (event.key === "Enter" && event.repeat) event.preventDefault()
        press.onKeyDown(event)
      },
    }
  }
  return { pinned, handlers, setPinned, setOrder }
}
