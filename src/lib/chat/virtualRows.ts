import { type Accessor, createSignal } from "solid-js"

/**
 * Experimental, simulator-only turn window. The wrapper for each turn stays
 * in flow and keeps its last measured height. The scroll controller remains
 * the only writer of scrollTop. This is not ready for production: find,
 * selection across unmounted rows, and stateful cards need further work.
 */
export interface VirtualTurn {
  mounted: Accessor<boolean>
  height: Accessor<number>
  ref: (element: HTMLElement) => void
  dispose: () => void
}

interface TurnState {
  key: string
  element?: HTMLElement
  near: boolean
  mounted: boolean
  setMounted: (mounted: boolean) => void
  setHeight: (height: number) => void
}

export function createVirtualRows(enabled: boolean) {
  const active = enabled && typeof IntersectionObserver !== "undefined"
  const turns = new Map<string, TurnState>()
  const elements = new WeakMap<Element, TurnState>()
  let root: HTMLElement | undefined
  let observer: IntersectionObserver | undefined
  let resizeObserver: ResizeObserver | undefined
  let tailKey: string | undefined

  const pinned = (turn: TurnState) => {
    const element = turn.element
    if (!element || turn.key === tailKey) return true
    if (element.contains(document.activeElement)) return true
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0)
      return false
    for (let index = 0; index < selection.rangeCount; index++) {
      if (selection.getRangeAt(index).intersectsNode(element)) return true
    }
    return false
  }

  const reconcile = (states: Iterable<TurnState>) => {
    const changes: Array<{ turn: TurnState; mounted: boolean }> = []
    for (const turn of states) {
      const mounted = turn.near || pinned(turn)
      if (mounted === turn.mounted) continue
      if (!mounted && turn.element) {
        // Read every height before removing its subtree; the stable wrapper
        // preserves the geometry the existing scroll owner relies on.
        const height = turn.element.getBoundingClientRect().height
        if (height <= 0) continue
        turn.setHeight(height)
      }
      changes.push({ turn, mounted })
    }
    for (const { turn, mounted } of changes) {
      turn.mounted = mounted
      turn.setMounted(mounted)
    }
  }

  const observe = () => {
    if (!root || !active) return
    observer?.disconnect()
    // IO percentages are relative to root width, so use viewport height in px.
    const margin = Math.max(1, Math.round(root.clientHeight * 1.5))
    observer = new IntersectionObserver(
      (entries) => {
        const changed: TurnState[] = []
        for (const entry of entries) {
          const turn = elements.get(entry.target)
          if (!turn) continue
          turn.near = entry.isIntersecting
          changed.push(turn)
        }
        reconcile(changed)
      },
      { root, rootMargin: `${margin}px 0px` }
    )
    for (const turn of turns.values()) {
      if (turn.element) observer.observe(turn.element)
    }
  }

  const attach = (element: HTMLElement) => {
    if (!active) return () => {}
    root = element
    observe()
    const abort = new AbortController()
    const refreshPins = () => queueMicrotask(() => reconcile(turns.values()))
    element.addEventListener("focusin", refreshPins, { signal: abort.signal })
    element.addEventListener("focusout", refreshPins, { signal: abort.signal })
    document.addEventListener("selectionchange", refreshPins, {
      signal: abort.signal,
    })
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(observe)
      resizeObserver.observe(element)
    }
    return () => {
      abort.abort()
      observer?.disconnect()
      resizeObserver?.disconnect()
      observer = undefined
      resizeObserver = undefined
      root = undefined
    }
  }

  const register = (key: string): VirtualTurn => {
    // All turns first render with their real height. This avoids replacing a
    // newly prepended page with guesses and gives us an exact placeholder.
    const [mounted, setMounted] = createSignal(true)
    const [height, setHeight] = createSignal(0)
    const turn: TurnState = {
      key,
      near: true,
      mounted: true,
      setMounted: (value) => setMounted(value),
      setHeight: (value) => setHeight(value),
    }
    turns.set(key, turn)
    return {
      mounted,
      height,
      ref(element) {
        turn.element = element
        elements.set(element, turn)
        observer?.observe(element)
      },
      dispose() {
        if (turn.element) {
          observer?.unobserve(turn.element)
          elements.delete(turn.element)
        }
        if (turns.get(key) === turn) turns.delete(key)
      },
    }
  }

  const setTail = (key: string | undefined) => {
    if (tailKey === key) return
    tailKey = key
    if (active) reconcile(turns.values())
  }

  return { active, attach, register, setTail }
}
