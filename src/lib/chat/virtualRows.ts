import { type Accessor, createSignal } from "solid-js"
import { revealElement } from "./scrollController"

/**
 * Experimental, simulator-only turn window. The wrapper for each turn stays
 * in flow and keeps its last measured height. The scroll controller remains
 * the only writer of scrollTop. This is not ready for production: find,
 * selection across unmounted rows, and stateful cards need further work.
 */
export interface VirtualTurn {
  mounted: Accessor<boolean>
  retainedProxy: Accessor<boolean>
  height: Accessor<number>
  searchableText: Accessor<string>
  setMeasuredHeight: (height: number) => void
  overlayRef: (element: HTMLElement | undefined) => void
  revealForKeyboard: () => void
  invalidate: () => void
  ref: (element: HTMLElement) => void
  dispose: () => void
}

interface TurnState {
  key: string
  element?: HTMLElement
  overlay?: HTMLElement
  mayUnmount: () => boolean
  near: boolean
  mounted: boolean
  findPending: boolean
  dirty: boolean
  retainedProxy: boolean
  interacted: boolean
  setMounted: (mounted: boolean) => void
  setRetainedProxy: (retained: boolean) => void
  setHeight: (height: number) => void
  setSearchableText: (text: string) => void
}

export function createVirtualRows(enabled: boolean) {
  const active = enabled && typeof IntersectionObserver !== "undefined"
  const turns = new Map<string, TurnState>()
  const elements = new WeakMap<Element, TurnState>()
  let root: HTMLElement | undefined
  let observer: IntersectionObserver | undefined
  let observerMargin = 0
  let resizeObserver: ResizeObserver | undefined
  let tailKey: string | undefined
  let interactionVersion = 0
  let deferredSelectionWork = false
  let selectionWasInFeed = false

  const selected = (element: HTMLElement) => {
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0)
      return false
    for (let index = 0; index < selection.rangeCount; index++) {
      if (selection.getRangeAt(index).intersectsNode(element)) return true
    }
    return false
  }

  const pinned = (
    turn: TurnState,
    overlayOpen: boolean,
    ignoreProxySelection = false
  ) => {
    const element = turn.element
    if (
      !element ||
      overlayOpen ||
      turn.key === tailKey ||
      turn.findPending ||
      turn.interacted ||
      !turn.mayUnmount()
    )
      return true
    if (
      element.contains(document.activeElement) ||
      turn.overlay?.contains(document.activeElement)
    )
      return true
    // A text part can still render a stateful Markdown control. Only the
    // ordinary message-action rail is eligible for deferred mounting.
    const surfaces = turn.overlay ? [element, turn.overlay] : [element]
    if (
      turn.mounted &&
      surfaces
        .flatMap((surface) => [
          ...surface.querySelectorAll('button, [role="button"]'),
        ])
        .some((control) => !control.closest(".response-actions"))
    )
      return true
    // Preserve media, editable drafts and expanded controls while the
    // prototype only handles ordinary text turns. Avatars are decorative.
    if (
      turn.mounted &&
      surfaces.some((surface) =>
        surface.querySelector(
          'img:not([data-slot="avatar-image"]), video, audio, canvas, iframe, input, textarea, select, [contenteditable="true"], [aria-expanded="true"], details[open]'
        )
      )
    )
      return true
    const hasSelection = !ignoreProxySelection && selected(element)
    if (hasSelection) selectionWasInFeed = true
    return hasSelection
  }

  // A find match can land in a placeholder's clipped text. Restore that
  // match in the real row before revealing it through the one scroll owner.
  // The range may span several markdown text nodes.
  const rangeForText = (
    element: HTMLElement,
    text: string,
    occurrence: number
  ) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    let content = ""
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest("[data-virtual-find-proxy]")) continue
      nodes.push(node as Text)
      content += node.textContent ?? ""
    }
    let start = -1
    for (let index = 0; index <= occurrence; index++) {
      start = content.indexOf(text, start + 1)
      if (start < 0) break
    }
    if (start < 0) return undefined
    const end = start + text.length
    let offset = 0
    let startNode: Text | undefined
    let startOffset = 0
    for (const node of nodes) {
      const next = offset + node.length
      if (!startNode && start < next) {
        startNode = node
        startOffset = start - offset
      }
      if (startNode && end <= next) {
        const range = document.createRange()
        range.setStart(startNode, startOffset)
        range.setEnd(node, end - offset)
        return range
      }
      offset = next
    }
    return undefined
  }

  const restoreFindMatch = () => {
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount)
      return false
    const elementFor = (node: Node | null) =>
      node instanceof Element ? node : node?.parentElement
    const first = elementFor(selection.anchorNode)?.closest<HTMLElement>(
      "[data-virtual-find-proxy]"
    )
    const last = elementFor(selection.focusNode)?.closest<HTMLElement>(
      "[data-virtual-find-proxy]"
    )
    if (!first || first !== last) return false
    const row = first.closest<HTMLElement>(".message-pair")
    const turn = row && elements.get(row)
    const text = selection.toString()
    if (!turn || !row || !text || turn.findPending) return false
    const before = document.createRange()
    before.setStart(first, 0)
    before.setEnd(
      selection.getRangeAt(0).startContainer,
      selection.getRangeAt(0).startOffset
    )
    const prefix = before.toString()
    let occurrence = 0
    for (
      let from = 0, at = prefix.indexOf(text, from);
      at >= 0;
      at = prefix.indexOf(text, from)
    ) {
      occurrence++
      from = at + 1
    }
    turn.findPending = true
    turn.mounted = true
    turn.setMounted(true)
    const version = interactionVersion
    requestAnimationFrame(() => {
      if (!row.isConnected) return
      const current = document.getSelection()
      const changed =
        interactionVersion !== version ||
        (current && !current.isCollapsed && current.toString() !== text)
      const range = changed ? undefined : rangeForText(row, text, occurrence)
      if (range && current) {
        if (turn.retainedProxy) {
          turn.retainedProxy = false
          turn.setRetainedProxy(false)
        }
        current.removeAllRanges()
        current.addRange(range)
        const target = range.startContainer.parentElement
        if (target) revealElement(target, { block: "center" })
      }
      turn.findPending = false
      reconcile([turn])
    })
    return true
  }

  const isOverlayOpen = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="menu"], [role="listbox"]'
      ),
    ].some(
      (element) =>
        !element.closest('[aria-hidden="true"], [hidden], [inert]') &&
        getComputedStyle(element).visibility !== "hidden" &&
        element.getClientRects().length > 0
    )

  const reconcile = (states: Iterable<TurnState>) => {
    const changes: Array<{ turn: TurnState; mounted: boolean }> = []
    // A menu or dialog may be portaled out of its originating turn. Keep all
    // turns alive until it closes rather than guessing which row owns it.
    const overlayOpen = isOverlayOpen()
    for (const turn of states) {
      // A selected placeholder must remain in the range, but the live overlay
      // can be evicted when it leaves overscan. Preserve its proxy and text.
      if (
        turn.retainedProxy &&
        turn.mounted &&
        !turn.near &&
        !pinned(turn, overlayOpen, true)
      ) {
        turn.mounted = false
        turn.setMounted(false)
        turn.retainedProxy = false
        turn.setRetainedProxy(false)
        continue
      }
      // Keep a selected proxy alive if the reader scrolls its row back into
      // view. The real content can mount alongside it without invalidating
      // the browser's range; it is excluded from selection until release.
      if (!turn.mounted && turn.element && selected(turn.element)) {
        selectionWasInFeed = true
        if (turn.near) {
          deferredSelectionWork = true
          turn.retainedProxy = true
          turn.setRetainedProxy(true)
          turn.mounted = true
          turn.setMounted(true)
        }
        continue
      }
      const mounted = turn.near || pinned(turn, overlayOpen)
      if (mounted === turn.mounted) continue
      if (!mounted && turn.element) {
        // Read every height before removing its subtree; the stable wrapper
        // preserves the geometry the existing scroll owner relies on.
        const height = turn.element.getBoundingClientRect().height
        if (height <= 0) continue
        turn.setHeight(height)
        // Keep a lightweight, selectable find proxy while the subtree is
        // absent. This is only a prototype: dynamic cards and search-result
        // focus still require browser-level verification.
        turn.setSearchableText(
          turn.element.innerText ?? turn.element.textContent ?? ""
        )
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
    // IO percentages are relative to root width, so use viewport height in px.
    const margin = Math.max(1, Math.round(root.clientHeight * 1.5))
    // ResizeObserver emits even if only width changes. The existing observer
    // already follows the root's geometry; rebuild only when overscan changes.
    if (observer && observerMargin === margin) return
    observer?.disconnect()
    observerMargin = margin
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

  const refreshChangedTurn = (turn: TurnState) => {
    const row = turn.element
    if (!turn.dirty || !row || !row.isConnected || selected(row)) return
    turn.dirty = false
    if (turn.mounted) return
    turn.findPending = true
    turn.mounted = true
    turn.setMounted(true)
    requestAnimationFrame(() => {
      if (!row.isConnected) return
      turn.findPending = false
      // The fresh subtree now supplies an exact new height and text. The
      // existing scroll controller owns any resulting anchor correction.
      reconcile([turn])
    })
  }

  const attach = (element: HTMLElement) => {
    if (!active) return () => {}
    root = element
    observe()
    const abort = new AbortController()
    const refreshPins = () =>
      queueMicrotask(() => {
        const overlayOpen = isOverlayOpen()
        for (const turn of turns.values()) {
          if (
            turn.retainedProxy &&
            turn.element &&
            !selected(turn.element) &&
            !overlayOpen &&
            !turn.overlay?.contains(document.activeElement)
          ) {
            turn.retainedProxy = false
            turn.setRetainedProxy(false)
          }
          refreshChangedTurn(turn)
        }
        deferredSelectionWork = [...turns.values()].some(
          (turn) => turn.dirty || turn.retainedProxy
        )
        reconcile(turns.values())
      })
    // A queued find restoration must not steal the user's newer click or key.
    for (const type of ["pointerdown", "keydown", "beforeinput"]) {
      document.addEventListener(type, () => interactionVersion++, {
        capture: true,
        signal: abort.signal,
      })
    }
    const pinInteractedRow = (event: Event) => {
      const target = event.target
      if (
        !(target instanceof Element) ||
        !target.closest(
          'button, [role="button"], a[href], input, textarea, select, [contenteditable="true"]'
        )
      )
        return
      const row = target.closest(".message-pair")
      const turn = row && elements.get(row)
      if (turn) turn.interacted = true
    }
    for (const type of ["pointerdown", "keydown", "click"]) {
      element.addEventListener(type, pinInteractedRow, {
        capture: true,
        signal: abort.signal,
      })
    }
    element.addEventListener("focusin", refreshPins, { signal: abort.signal })
    element.addEventListener("focusout", refreshPins, { signal: abort.signal })
    document.addEventListener(
      "selectionchange",
      () => {
        // Cursor movement in the composer also fires document selectionchange.
        // Avoid walking every turn unless a feed selection exists or just ended.
        const selectionIsInFeed = selected(element)
        if (!selectionIsInFeed && !selectionWasInFeed && !deferredSelectionWork)
          return
        selectionWasInFeed = selectionIsInFeed
        if (!restoreFindMatch()) refreshPins()
      },
      {
        signal: abort.signal,
      }
    )
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(observe)
      resizeObserver.observe(element)
    }
    return () => {
      abort.abort()
      observer?.disconnect()
      resizeObserver?.disconnect()
      observer = undefined
      observerMargin = 0
      selectionWasInFeed = false
      resizeObserver = undefined
      root = undefined
    }
  }

  const register = (
    key: string,
    mayUnmount: () => boolean = () => true
  ): VirtualTurn => {
    // All turns first render with their real height. This avoids replacing a
    // newly prepended page with guesses and gives us an exact placeholder.
    // Browser callbacks and a tail change from a Solid effect can reconcile
    // synchronously within an owned scope.
    const [mounted, setMounted] = createSignal(true, { ownedWrite: true })
    const [retainedProxy, setRetainedProxy] = createSignal(false, {
      ownedWrite: true,
    })
    const [height, setHeight] = createSignal(0, { ownedWrite: true })
    const [searchableText, setSearchableText] = createSignal("", {
      ownedWrite: true,
    })
    const turn: TurnState = {
      key,
      mayUnmount,
      near: true,
      mounted: true,
      findPending: false,
      dirty: false,
      retainedProxy: false,
      interacted: false,
      setMounted: (value) => setMounted(value),
      setRetainedProxy: (value) => setRetainedProxy(value),
      setHeight: (value) => setHeight(value),
      setSearchableText: (value) => setSearchableText(value),
    }
    turns.set(key, turn)
    return {
      mounted,
      retainedProxy,
      height,
      searchableText,
      setMeasuredHeight(height) {
        if (height > 0) turn.setHeight(height)
      },
      overlayRef(element) {
        if (turn.overlay) elements.delete(turn.overlay)
        turn.overlay = element
        if (element) elements.set(element, turn)
      },
      invalidate() {
        turn.dirty = true
        if (turn.element && selected(turn.element)) deferredSelectionWork = true
        refreshChangedTurn(turn)
      },
      revealForKeyboard() {
        const row = turn.element
        if (!row || turn.mounted) return
        turn.findPending = true
        turn.mounted = true
        turn.setMounted(true)
        const version = interactionVersion
        requestAnimationFrame(() => {
          if (!row.isConnected) return
          if (interactionVersion === version) {
            const candidates = row.querySelectorAll<HTMLElement>(
              'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
            const target = [...candidates].find(
              (element) =>
                !element.closest('[aria-hidden="true"], [hidden], [inert]') &&
                getComputedStyle(element).visibility !== "hidden" &&
                element.getClientRects().length > 0
            )
            if (target) {
              target.focus({ preventScroll: true })
              revealElement(target, { block: "nearest" })
            } else {
              // Some read-only turns have no action. Keep the restored text
              // reachable rather than dropping focus back to the document.
              row.tabIndex = -1
              row.focus({ preventScroll: true })
              revealElement(row, { block: "nearest" })
            }
          }
          turn.findPending = false
          reconcile([turn])
        })
      },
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
