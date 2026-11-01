import { type Accessor, createSignal } from "solid-js"
import { FEED_ROW_SELECTOR } from "./scrollController"

/**
 * In-flow row virtualization for the chat feed.
 *
 * Every timeline entry keeps a lightweight wrapper element in normal document
 * flow (`[data-feed-row]`). Only rows near the viewport mount their content;
 * the rest render as an empty wrapper with the height the row last measured
 * at (or an estimate). Because the wrappers stay in flow:
 *
 * - the layout the scroll controller relies on is unchanged: the last turn is
 *   always mounted and keeps its `min-height: calc(100cqh - …)`;
 * - "which rows are near the viewport" is answered by ONE IntersectionObserver
 *   with an overscan rootMargin, never by reading scroll offsets;
 * - unmounting is exact (the placeholder takes the measured height) and
 *   mounting a row whose real height differs from its estimate is a layout
 *   change above or below the reader that the scroll controller's anchor
 *   corrects, the same as an image loading. The virtualizer never writes
 *   scroll position itself.
 *
 * Rows that must stay mounted regardless: the tail row (the live turn), any
 * row containing focus, and every row spanned by a non-collapsed selection.
 *
 * `?virtualRows=0` (or localStorage `ditto:virtualRows=0`) mounts everything,
 * for before/after measurement on the same build.
 */

const DEFAULT_ESTIMATE_PX = 180
/** Mount rows within this many viewports above and below. */
const OVERSCAN_VIEWPORTS = 1.5

export interface VirtualRowHandle {
  mounted: Accessor<boolean>
  /** Height the empty wrapper takes while unmounted. */
  placeholderHeight: Accessor<number>
  ref: (element: HTMLElement) => void
  dispose: () => void
}

export interface VirtualRowStats {
  enabled: boolean
  total: number
  mounted: number
  pinned: number
  mountTransitions: number
  unmountTransitions: number
}

export interface VirtualRows {
  enabled: boolean
  attach(root: HTMLElement): () => void
  register(key: string, initiallyMounted: boolean): VirtualRowHandle
  setTail(key: string | undefined): void
  stats(): VirtualRowStats
}

interface RowState {
  key: string
  el?: HTMLElement
  near: boolean
  mounted: boolean
  setMounted: (value: boolean) => void
  height: number
  setHeight: (value: number) => void
}

export function virtualRowsEnabledByDefault(): boolean {
  if (typeof window === "undefined") return true
  try {
    const param = new URLSearchParams(window.location.search).get("virtualRows")
    if (param === "0") return false
    if (param === "1") return true
    return window.localStorage.getItem("ditto:virtualRows") !== "0"
  } catch {
    return true
  }
}

const rowKeyOf = (node: Node | null): string | null => {
  const element = node instanceof Element ? node : (node?.parentElement ?? null)
  const row = element?.closest<HTMLElement>(FEED_ROW_SELECTOR)
  return row?.dataset.feedRowKey ?? null
}

export function createVirtualRows(
  options: {
    enabled?: boolean
    /** Called once, synchronously, before a batch of rows mount/unmount. */
    beforeChange?: () => void
  } = {}
): VirtualRows {
  // Without IntersectionObserver (jsdom) nothing could ever mount a row back.
  const enabled =
    (options.enabled ?? virtualRowsEnabledByDefault()) &&
    typeof IntersectionObserver !== "undefined"
  const rows = new Map<string, RowState>()
  const byElement = new WeakMap<Element, RowState>()
  let root: HTMLElement | undefined
  let io: IntersectionObserver | undefined
  let tailKey: string | undefined
  let focusKey: string | null = null
  let selectionKeys = new Set<string>()
  let measuredTotal = 0
  let measuredCount = 0
  let mountTransitions = 0
  let unmountTransitions = 0

  const estimate = () =>
    measuredCount > 0
      ? Math.round(measuredTotal / measuredCount)
      : DEFAULT_ESTIMATE_PX

  const isPinned = (key: string) =>
    key === tailKey || key === focusKey || selectionKeys.has(key)

  /** Apply a batch of wanted states: measure leaving rows, then flip. */
  const reconcile = (candidates: Iterable<RowState>) => {
    if (!enabled) return
    const changes: Array<[RowState, boolean]> = []
    for (const row of candidates) {
      const want = row.near || isPinned(row.key)
      if (want !== row.mounted) changes.push([row, want])
    }
    if (changes.length === 0) return
    options.beforeChange?.()
    for (const [row, want] of changes) {
      if (!want && row.el) {
        const height = row.el.getBoundingClientRect().height
        if (height > 0) {
          row.setHeight(height)
          measuredTotal += height
          measuredCount += 1
        }
      }
    }
    for (const [row, want] of changes) {
      row.mounted = want
      row.setMounted(want)
      if (want) mountTransitions += 1
      else unmountTransitions += 1
    }
  }

  const ensureObserver = () => {
    if (io || !root || !enabled) return
    if (typeof IntersectionObserver === "undefined") return
    const margin = `${Math.round(OVERSCAN_VIEWPORTS * 100)}%`
    io = new IntersectionObserver(
      (entries) => {
        const touched: RowState[] = []
        for (const entry of entries) {
          const row = byElement.get(entry.target)
          if (!row) continue
          row.near = entry.isIntersecting
          touched.push(row)
        }
        reconcile(touched)
      },
      { root, rootMargin: `${margin} 0px ${margin} 0px` }
    )
    for (const row of rows.values()) if (row.el) io.observe(row.el)
  }

  const onFocusIn = (event: FocusEvent) => {
    const key = rowKeyOf(event.target as Node | null)
    const previous = focusKey
    focusKey = key
    reconcile(
      [previous, key]
        .filter((k): k is string => !!k)
        .map((k) => rows.get(k))
        .filter((row): row is RowState => !!row)
    )
  }

  const onFocusOut = () => {
    queueMicrotask(() => {
      const active = document.activeElement
      if (root && active && root.contains(active)) return
      const previous = focusKey
      focusKey = null
      const row = previous ? rows.get(previous) : undefined
      if (row) reconcile([row])
    })
  }

  const onSelectionChange = () => {
    if (!root) return
    const selection = document.getSelection()
    const next = new Set<string>()
    if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
      const startKey = rowKeyOf(selection.anchorNode)
      const endKey = rowKeyOf(selection.focusNode)
      if (startKey || endKey) {
        // Every row between the two ends stays mounted, or unmounting the
        // middle would cut the selection.
        const ordered = root.querySelectorAll<HTMLElement>(FEED_ROW_SELECTOR)
        let inside = false
        for (const element of ordered) {
          const key = element.dataset.feedRowKey
          if (!key) continue
          const isEnd = key === startKey || key === endKey
          if (isEnd || inside) next.add(key)
          if (isEnd && startKey !== endKey) inside = !inside
          if (isEnd && (!startKey || !endKey)) inside = false
        }
      }
    }
    const affected = new Set([...selectionKeys, ...next])
    selectionKeys = next
    reconcile(
      [...affected]
        .map((key) => rows.get(key))
        .filter((row): row is RowState => !!row)
    )
  }

  const attach = (element: HTMLElement) => {
    root = element
    ensureObserver()
    const abort = new AbortController()
    if (enabled) {
      element.addEventListener("focusin", onFocusIn, { signal: abort.signal })
      element.addEventListener("focusout", onFocusOut, {
        signal: abort.signal,
      })
      document.addEventListener("selectionchange", onSelectionChange, {
        signal: abort.signal,
      })
    }
    return () => {
      abort.abort()
      io?.disconnect()
      io = undefined
      if (root === element) root = undefined
    }
  }

  const register = (key: string, initiallyMounted: boolean) => {
    const startMounted = !enabled || initiallyMounted || isPinned(key)
    const [mounted, setMounted] = createSignal(startMounted)
    const [placeholderHeight, setHeight] = createSignal(estimate())
    const state: RowState = {
      key,
      near: startMounted,
      mounted: startMounted,
      setMounted: (value) => setMounted(value),
      height: estimate(),
      setHeight: (value) => {
        state.height = value
        setHeight(value)
      },
    }
    rows.set(key, state)
    return {
      mounted,
      placeholderHeight,
      ref: (el: HTMLElement) => {
        if (state.el && state.el !== el) {
          io?.unobserve(state.el)
          byElement.delete(state.el)
        }
        state.el = el
        byElement.set(el, state)
        io?.observe(el)
        ensureObserver()
      },
      dispose: () => {
        if (state.el) {
          io?.unobserve(state.el)
          byElement.delete(state.el)
        }
        if (rows.get(key) === state) rows.delete(key)
      },
    }
  }

  const setTail = (key: string | undefined) => {
    if (key === tailKey) return
    const previous = tailKey
    tailKey = key
    reconcile(
      [previous, key]
        .filter((k): k is string => !!k)
        .map((k) => rows.get(k))
        .filter((row): row is RowState => !!row)
    )
  }

  const stats = (): VirtualRowStats => {
    let mounted = 0
    let pinned = 0
    for (const row of rows.values()) {
      if (row.mounted) mounted += 1
      if (isPinned(row.key)) pinned += 1
    }
    return {
      enabled,
      total: rows.size,
      mounted,
      pinned,
      mountTransitions,
      unmountTransitions,
    }
  }

  return { enabled, attach, register, setTail, stats }
}
