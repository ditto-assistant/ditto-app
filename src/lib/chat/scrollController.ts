/**
 * ScrollController — the single owner of the chat feed's scroll position.
 *
 * Foundation B: the feed scroller (`.messages-scroll-view`) is
 * `flex-direction: column-reverse` with ONE inner wrapper that holds the rows
 * in normal (chronological) order. The browser therefore treats the BOTTOM as
 * the scroll origin:
 *
 *   scrollTop === 0   the latest message is in view
 *   scrollTop  <  0   the reader has scrolled up by |scrollTop| px
 *
 * Because the origin is the bottom, the cases the old machinery fought need
 * no script at all:
 *   - a reply streaming in, a new row, a late image below the fold: a reader
 *     at the origin stays at the origin (pinned to the latest);
 *   - the keyboard or composer changing the viewport height: the bottom edge
 *     is the fixed edge, so the last message stays where it was;
 *   - older history prepended at the top: it lands on the far side of the
 *     origin, so the visible rows do not move.
 *
 * A reader who has scrolled up while the bottom grows is held by the
 * browser's own scroll anchoring (`overflow-anchor: auto`, Chromium). Engines
 * without it (WebKit/Safari as of 17-18) get one fallback here: the block being
 * read, held at its distance from the bottom edge by a ResizeObserver, before
 * paint.
 *
 * Everything that still has to move the feed on purpose goes through this
 * module and nowhere else: jump to latest, a send, opening a thread, a jump
 * to a day, and resuming a saved reading position. Every write is counted on
 * `window.__dittoChatScrollWrites` so a capture can prove what moved the feed.
 */

export const CHAT_SCROLL_SELECTOR = ".messages-scroll-view"
/** Within this many px of the origin the reader is "at the latest message". */
export const AT_LATEST_TOLERANCE_PX = 24
/** Minimum viewport shrink (px) treated as a soft keyboard opening (vs tiny composer/chrome jitter). */
const KEYBOARD_SHRINK_MIN_PX = 80
/** Max gap (ms) between consecutive resize frames belonging to one animated keyboard transition. */
const KEYBOARD_SHRINK_BURST_MS = 450
/** Desktop breakpoint: window resizes above this without `kb-open` are not soft keyboards. */
const DESKTOP_VIEWPORT_MIN_PX = 1024
/** Within this many px of the far end the reader is "at the oldest loaded row". */
export const AT_OLDEST_TOLERANCE_PX = 150
/** Beyond this many viewports a smooth scroll lands wherever late rows leave it. */
const SMOOTH_MAX_VIEWPORTS = 3
/** Frames a saved position may wait for its anchor row to render. */
const RESTORE_FRAME_BUDGET = 8

const ROW_SELECTOR = "[data-message-id]"
/** The turn a send reserves the viewport for (ChatFeed's TurnRow). */
const LATEST_TURN_SELECTOR = ".message-pair[data-latest-turn]"
/**
 * Where a lifted turn's top edge sits below the top of the feed: the 12px
 * the reservation leaves above it (ChatFeed.css, `.message-pair[data-latest-turn]`).
 */
export const LIFT_TOP_INSET_PX = 12

export type ChatScrollWriteReason =
  | "latest"
  | "send"
  | "thread-open"
  | "restore"
  | "offset"
  | "anchor-fallback"
  | "reveal"
  | "lift"

declare global {
  interface Window {
    /** Count of programmatic feed scroll writes, by reason (Foundation B). */
    __dittoChatScrollWrites?: Partial<Record<ChatScrollWriteReason, number>>
  }
}

const countWrite = (reason: ChatScrollWriteReason) => {
  if (typeof window === "undefined") return
  const writes = (window.__dittoChatScrollWrites ??= {})
  writes[reason] = (writes[reason] ?? 0) + 1
}

/* ------------------------------------------------------------------------ *
 * Geometry. Every reader of the feed's position uses these, never raw
 * scrollTop arithmetic: in column-reverse scrollTop is 0 at the bottom and
 * negative above it, and some engines report a small positive value while
 * rubber-banding past the origin.
 * ------------------------------------------------------------------------ */

export interface ChatScrollMetrics {
  /** Native scrollTop (<= 0). */
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  maxScroll: number
  /** px between the bottom of the viewport and the latest content. */
  fromLatest: number
  /** px between the top of the viewport and the oldest loaded content. */
  fromOldest: number
  atLatest: boolean
  atOldest: boolean
}

export const readChatScroll = (el: HTMLElement): ChatScrollMetrics => {
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
  const fromLatest = Math.min(maxScroll, Math.max(0, -el.scrollTop))
  const fromOldest = Math.max(0, maxScroll - fromLatest)
  return {
    scrollTop: el.scrollTop,
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
    maxScroll,
    fromLatest,
    fromOldest,
    atLatest: fromLatest <= AT_LATEST_TOLERANCE_PX,
    atOldest: maxScroll > 0 && fromOldest <= AT_OLDEST_TOLERANCE_PX,
  }
}

/** Native scrollTop that puts `fromLatest` px of content below the viewport. */
const nativeTopFor = (el: HTMLElement, fromLatest: number) => {
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
  return -Math.min(maxScroll, Math.max(0, fromLatest))
}

/* ------------------------------------------------------------------------ *
 * Saved positions: a row id plus where its bottom edge sat above the bottom
 * of the viewport. Bottom-relative, because the bottom is the edge this
 * scroller keeps fixed.
 * ------------------------------------------------------------------------ */

export interface ChatScrollPosition {
  fromLatest: number
  anchor?: {
    /** The row's current id; the fallback for rows without a turn key. */
    messageId: string
    /**
     * The turn's `data-turn-key`: the id the row was first drawn with. A
     * turn's `data-message-id` moves from `pending-*`/`remote-*` to its saved
     * pair id while the reader is away, so a position saved on a fresh turn
     * must be found again by the key that does not change.
     */
    turnKey?: string
    fromBottom: number
  }
}

const escapeId = (value: string) =>
  typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(value)
    : value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')

/** The row nearest the bottom edge of the viewport that is in view. */
const bottomAnchorRow = (el: HTMLElement): HTMLElement | undefined => {
  const box = el.getBoundingClientRect()
  const rows = el.querySelectorAll<HTMLElement>(ROW_SELECTOR)
  // Rows run oldest to newest down the page, so the last one starting above
  // the bottom edge is found by bisection: the WebKit fallback asks on every
  // scroll event, and a reader deep in a long thread has many rows below.
  let low = 0
  let high = rows.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (rows[middle].getBoundingClientRect().top < box.bottom - 1) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  const row = found >= 0 ? rows[found] : undefined
  return row && row.getBoundingClientRect().bottom > box.top + 1
    ? row
    : undefined
}

const rowFromBottom = (el: HTMLElement, row: HTMLElement) =>
  el.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom

/** How far into a row the WebKit fallback looks for the block being read. */
const FALLBACK_ANCHOR_MAX_DEPTH = 12

/**
 * The block a reader is looking at inside `row`: from the row, step into the
 * last child that starts above the viewport's bottom edge (and is in view)
 * until there is none. A turn that is still streaming keeps its bottom edge on
 * the origin, so the row itself never appears to move; the block above the
 * growth does.
 */
const fallbackAnchorNode = (el: HTMLElement, row: HTMLElement) => {
  const box = el.getBoundingClientRect()
  let node = row
  for (let depth = 0; depth < FALLBACK_ANCHOR_MAX_DEPTH; depth += 1) {
    let next: HTMLElement | undefined
    for (
      let child = node.lastElementChild;
      child;
      child = child.previousElementSibling
    ) {
      if (!(child instanceof HTMLElement)) continue
      const rect = child.getBoundingClientRect()
      if (rect.height === 0) continue
      if (rect.top < box.bottom - 1) {
        if (rect.bottom > box.top + 1) next = child
        break
      }
    }
    if (!next) break
    node = next
  }
  return node
}

/** px between an element's top edge and the bottom of the viewport. */
const topFromBottom = (el: HTMLElement, node: HTMLElement) =>
  el.getBoundingClientRect().bottom - node.getBoundingClientRect().top

export const captureChatScrollPosition = (
  el: HTMLElement
): ChatScrollPosition => {
  const { fromLatest } = readChatScroll(el)
  const row = bottomAnchorRow(el)
  const messageId = row?.dataset.messageId
  const turnKey = row?.dataset.turnKey
  return {
    fromLatest,
    anchor:
      row && messageId
        ? {
            messageId,
            ...(turnKey ? { turnKey } : {}),
            fromBottom: rowFromBottom(el, row),
          }
        : undefined,
  }
}

/** The saved anchor's row: by turn key first, then by its id at save time. */
const findAnchorRow = (
  el: HTMLElement,
  anchor: NonNullable<ChatScrollPosition["anchor"]>
): HTMLElement | null =>
  (anchor.turnKey
    ? el.querySelector<HTMLElement>(
        `[data-turn-key="${escapeId(anchor.turnKey)}"]`
      )
    : null) ??
  el.querySelector<HTMLElement>(
    `[data-message-id="${escapeId(anchor.messageId)}"]`
  )

/* ------------------------------------------------------------------------ *
 * The controller.
 * ------------------------------------------------------------------------ */

export interface ChatScrollController {
  readonly element: HTMLElement
  metrics: () => ChatScrollMetrics
  /** Jump to the latest message (scrollTop 0). */
  toLatest: (options?: {
    smooth?: boolean
    reason?: ChatScrollWriteReason
  }) => void
  /** Move to a native scrollTop target (<= 0), e.g. a day heading. */
  toOffset: (nativeTop: number, options?: { smooth?: boolean }) => void
  /** Bring an element inside the feed into view (a field in a card, say). */
  reveal: (target: HTMLElement, options?: RevealOptions) => void
  /**
   * Lifted: keep the latest turn's prompt at the top of the feed while its
   * reply grows below it, until the reader scrolls or asks to move.
   */
  /**
   * Hold the latest turn at the top while it grows. `turnKey` is that turn's
   * `data-turn-key`: until a row with it holds the latest slot, the lift
   * waits rather than binding the previous turn.
   */
  liftLatest: (turnKey?: string) => void
  /** Whether a send's turn is being held at the top (for tests and captures). */
  isLifted: () => boolean
  capture: () => ChatScrollPosition
  /** Resume a saved position; resolves to whether it landed. */
  restore: (position: ChatScrollPosition) => Promise<boolean>
  dispose: () => void
}

interface ControllerOptions {
  reducedMotion?: () => boolean
  /**
   * The main transcript's controller: the one a surface departure saves
   * under the active feed key. A second scroller (the temporary chat) is
   * registered too, so revealElement reaches it, but never stands in for
   * the main feed.
   */
  primary?: boolean
}

export interface RevealOptions {
  /** "nearest" moves only as far as needed; "center" centres the target. */
  block?: "nearest" | "center"
  smooth?: boolean
}

const supportsNativeAnchoring = () =>
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("overflow-anchor", "auto")

const liveControllers = new Set<ChatScrollController>()
let primaryController: ChatScrollController | null = null

/** The main feed's controller, if mounted. */
export const activeChatScrollController = () => primaryController

export function createChatScrollController(
  element: HTMLElement,
  content: HTMLElement,
  options: ControllerOptions = {}
): ChatScrollController {
  let restoreRun = 0
  const reduced = () => options.reducedMotion?.() === true

  const write = (
    top: number,
    reason: ChatScrollWriteReason,
    smooth = false
  ) => {
    countWrite(reason)
    if (smooth && typeof element.scrollTo === "function") {
      element.scrollTo({ top, behavior: "smooth" })
    } else {
      element.scrollTop = top
    }
  }

  const shouldSmooth = (target: number, requested?: boolean) =>
    requested === true &&
    !reduced() &&
    Math.abs(element.scrollTop - target) <=
      element.clientHeight * SMOOTH_MAX_VIEWPORTS

  let lastClientHeight = element.clientHeight
  let pinnedToLatest = readChatScroll(element).atLatest
  const syncPinnedToLatest = () => {
    pinnedToLatest = readChatScroll(element).atLatest
  }

  /* Lifted. A send gives its turn a compact CSS buffer so short replies sit
     comfortably in context without emptying the viewport. The scroller's
     origin is the bottom, so once a longer reply outgrows the viewport,
     staying at the origin would carry the prompt up and out of view: the feed
     would follow the stream. While lifted, a growth that moves the turn's top
     above its inset is answered here, before paint, by scrolling up by
     exactly that much. A finger, wheel, key or pointer on the feed ends it,
     as does any other request (Jump to latest, a thread opening, a restore),
     or a viewport shrink (such as opening a mobile keyboard) while pinned to
     the latest message. */
  let lifted: { row: HTMLElement | null; turnKey?: string } | null = null
  let liftObserver: ResizeObserver | undefined
  let cumulativeKeyboardShrinkPx = 0
  let lastShrinkAt = 0
  const endLift = () => {
    lifted = null
    cumulativeKeyboardShrinkPx = 0
    lastShrinkAt = 0
  }
  const holdLift = () => {
    if (!lifted) return
    const row =
      lifted.row && lifted.row.isConnected
        ? lifted.row
        : content.querySelector<HTMLElement>(LATEST_TURN_SELECTOR)
    if (!row) return
    // The send's own row is not drawn yet: wait for it.
    if (!lifted.row && lifted.turnKey && row.dataset.turnKey !== lifted.turnKey)
      return
    // A newer turn took over the latest slot (another device's message, say):
    // that is not the turn this device lifted.
    if (lifted.row && row !== lifted.row) return endLift()
    if (!row.matches(LATEST_TURN_SELECTOR)) return endLift()
    lifted.row = row
    const top =
      row.getBoundingClientRect().top - element.getBoundingClientRect().top
    const drift = LIFT_TOP_INSET_PX - top
    if (drift > 0.5) {
      write(element.scrollTop - drift, "lift")
      syncPinnedToLatest()
    }
  }
  const userMoves = ["wheel", "touchstart", "pointerdown", "keydown"] as const
  const onUserMove = (event: Event) => {
    // Typing in a field inside the feed is not a request to scroll it.
    if (
      event.type === "keydown" &&
      event.target instanceof HTMLElement &&
      event.target.closest("input, textarea, [contenteditable]")
    )
      return
    endLift()
  }

  /* WebKit fallback: no native scroll anchoring, so a reader above the
     origin would see the bottom's growth push their rows up. Keep the block
     being read (inside the row nearest the viewport's bottom edge) at the same
     distance from that edge. The block, not the row: when the reader is inside
     the turn that is streaming, that row's bottom never moves. If the block is
     re-rendered away, the row's top edge stands in for it.

     Only the observer corrects; the scroll handler only re-records. A
     scrollTop write while iOS is coasting cancels the fling (measured in the
     simulator: a flick that coasts 530px stopped dead at the first write), so
     growth during a finger or a coast is left to move the text and the hold
     resumes once the feed is still. */
  let fallbackAnchor: {
    row: HTMLElement
    rowTop: number
    node: HTMLElement
    nodeTop: number
  } | null = null
  let fallbackObserver: ResizeObserver | undefined
  let viewportObserver: ResizeObserver | undefined
  const useFallbackAnchoring =
    !supportsNativeAnchoring() && typeof ResizeObserver !== "undefined"
  const rememberFallbackAnchor = () => {
    if (!useFallbackAnchoring) return
    if (readChatScroll(element).atLatest) {
      fallbackAnchor = null
      return
    }
    const row = bottomAnchorRow(element)
    if (!row) {
      fallbackAnchor = null
      return
    }
    const node = fallbackAnchorNode(element, row)
    fallbackAnchor = {
      row,
      rowTop: topFromBottom(element, row),
      node,
      nodeTop: topFromBottom(element, node),
    }
  }

  /* Viewport shrink (e.g. mobile soft keyboard opening): when the reader was
     at the latest message, keep the bottom pinned (scrollTop === 0) and release
     any post-send lift. Without this, Chromium's overflow-anchor shifts a
     slightly-negative scrollTop (within AT_LATEST_TOLERANCE_PX) by the full
     keyboard height, and a lingering post-send lift scrolls up into the turn,
     breaking bottom-stickiness and popping up "Jump to latest". */
  const isMobileKeyboardViewport = () =>
    (typeof document !== "undefined" &&
      document.body.classList.contains("kb-open")) ||
    (typeof window !== "undefined" &&
      window.innerWidth < DESKTOP_VIEWPORT_MIN_PX)

  const handleViewportResize = () => {
    const nextHeight = element.clientHeight
    const shrinkPx =
      lastClientHeight > 0 && nextHeight > 0 ? lastClientHeight - nextHeight : 0
    lastClientHeight = nextHeight
    if (shrinkPx < 0) {
      cumulativeKeyboardShrinkPx = 0
      lastShrinkAt = 0
    }
    const keyboardViewport = isMobileKeyboardViewport()
    if (shrinkPx > 0 && (pinnedToLatest || (lifted && keyboardViewport))) {
      // Accumulate consecutive shrink callbacks within one mobile keyboard
      // animation burst so animated soft keyboards (whose per-frame deltas are
      // each < KEYBOARD_SHRINK_MIN_PX) release an active lift without treating
      // ordinary desktop window resizes or spaced-out typing as keyboard opens.
      if (lifted && keyboardViewport) {
        const now = Date.now()
        if (lastShrinkAt > 0 && now - lastShrinkAt > KEYBOARD_SHRINK_BURST_MS) {
          cumulativeKeyboardShrinkPx = 0
        }
        lastShrinkAt = now
        cumulativeKeyboardShrinkPx += shrinkPx
        if (cumulativeKeyboardShrinkPx >= KEYBOARD_SHRINK_MIN_PX) {
          endLift()
        }
      }
      if (!lifted) {
        fallbackAnchor = null
        if (element.scrollTop !== 0) write(0, "latest")
        pinnedToLatest = true
        return true
      }
      return false
    }
    syncPinnedToLatest()
    return false
  }

  const onScroll = () => {
    if (
      lastClientHeight > 0 &&
      element.clientHeight > 0 &&
      element.clientHeight < lastClientHeight
    ) {
      if (handleViewportResize()) return
    } else {
      syncPinnedToLatest()
    }
    rememberFallbackAnchor()
  }
  element.addEventListener("scroll", onScroll, { passive: true })
  if (typeof ResizeObserver !== "undefined") {
    viewportObserver = new ResizeObserver(() => {
      handleViewportResize()
    })
    viewportObserver.observe(element)
  }
  if (useFallbackAnchoring) {
    fallbackObserver = new ResizeObserver(() => {
      // Lifted owns the position while the turn grows.
      if (lifted) return
      const anchor = fallbackAnchor
      if (!anchor || !anchor.row.isConnected) {
        rememberFallbackAnchor()
        return
      }
      if (readChatScroll(element).atLatest) {
        fallbackAnchor = null
        return
      }
      // Content moved up on screen when the bottom grew (its distance from the
      // bottom edge increased): scroll up by the same amount, i.e. make
      // scrollTop more negative by (current - remembered).
      const drift = anchor.node.isConnected
        ? anchor.nodeTop - topFromBottom(element, anchor.node)
        : anchor.rowTop - topFromBottom(element, anchor.row)
      if (Math.abs(drift) > 0.5) {
        write(element.scrollTop + drift, "anchor-fallback")
      }
      rememberFallbackAnchor()
    })
    fallbackObserver.observe(content)
    fallbackObserver.observe(element)
  }

  const controller: ChatScrollController = {
    element,
    metrics: () => readChatScroll(element),
    toLatest: ({ smooth, reason = "latest" } = {}) => {
      restoreRun += 1
      endLift()
      fallbackAnchor = null
      pinnedToLatest = true
      if (element.scrollTop === 0) return
      write(0, reason, shouldSmooth(0, smooth))
    },
    toOffset: (nativeTop, { smooth } = {}) => {
      restoreRun += 1
      endLift()
      const target = nativeTopFor(element, -nativeTop)
      write(target, "offset", shouldSmooth(target, smooth))
      syncPinnedToLatest()
      rememberFallbackAnchor()
    },
    reveal: (target, { block = "nearest", smooth } = {}) => {
      if (!element.contains(target)) return
      restoreRun += 1
      endLift()
      const box = element.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      // Positive moves the content up, in column-reverse as in normal flow.
      let delta = 0
      if (block === "center")
        delta = rect.top + rect.height / 2 - (box.top + box.height / 2)
      else if (rect.top < box.top) delta = rect.top - box.top
      else if (rect.bottom > box.bottom)
        delta = Math.min(rect.bottom - box.bottom, rect.top - box.top)
      if (Math.abs(delta) < 1) return
      const max = Math.max(0, element.scrollHeight - element.clientHeight)
      const top = Math.min(0, Math.max(-max, element.scrollTop + delta))
      if (top === element.scrollTop) return
      write(top, "reveal", shouldSmooth(top, smooth))
      syncPinnedToLatest()
      rememberFallbackAnchor()
    },
    liftLatest: (turnKey) => {
      lifted = { row: null, turnKey }
      cumulativeKeyboardShrinkPx = 0
      if (!liftObserver && typeof ResizeObserver !== "undefined") {
        liftObserver = new ResizeObserver(holdLift)
        // Observe content growth only: shrinking the viewport (e.g. opening
        // the mobile keyboard) must not trigger lift to pull the reader away
        // from the bottom.
        liftObserver.observe(content)
        for (const type of userMoves)
          element.addEventListener(type, onUserMove, { passive: true })
      }
      holdLift()
    },
    isLifted: () => lifted !== null,
    capture: () => captureChatScrollPosition(element),
    restore: (position) => {
      endLift()
      const run = ++restoreRun
      return new Promise<boolean>((resolve) => {
        let frames = 0
        const attempt = () => {
          if (run !== restoreRun || !element.isConnected) return resolve(false)
          // Unlaid-out geometry answers 0 to everything; wait for real rows.
          const ready = element.clientHeight > 0
          const row =
            ready && position.anchor
              ? findAnchorRow(element, position.anchor)
              : null
          if (row && position.anchor) {
            // Scrolling up (more negative) moves rows down toward the
            // bottom edge, so close the gap by the target minus the current.
            const drift =
              position.anchor.fromBottom - rowFromBottom(element, row)
            if (Math.abs(drift) > 0.5)
              write(element.scrollTop + drift, "restore")
            syncPinnedToLatest()
            rememberFallbackAnchor()
            return resolve(true)
          }
          frames += 1
          if (frames < RESTORE_FRAME_BUDGET) {
            requestAnimationFrame(attempt)
            return
          }
          // The row is gone (deleted, or beyond the loaded page): the reader
          // gets the newest message, never a stranded offset.
          if (element.scrollTop !== 0) write(0, "restore")
          syncPinnedToLatest()
          resolve(false)
        }
        attempt()
      })
    },
    dispose: () => {
      restoreRun += 1
      endLift()
      element.removeEventListener("scroll", onScroll)
      viewportObserver?.disconnect()
      fallbackObserver?.disconnect()
      liftObserver?.disconnect()
      for (const type of userMoves)
        element.removeEventListener(type, onUserMove)
      liveControllers.delete(controller)
      if (primaryController === controller) primaryController = null
    },
  }

  liveControllers.add(controller)
  if (options.primary) primaryController = controller
  return controller
}

/**
 * Bring `target` into view. Inside the mounted feed this asks its controller,
 * so the feed keeps one writer; anywhere else it is a plain scrollIntoView.
 * Components that can render inside the feed use this, never scrollIntoView.
 */
export const revealElement = (
  target: HTMLElement,
  options: RevealOptions = {}
): void => {
  const controller = [...liveControllers].find((live) =>
    live.element.contains(target)
  )
  if (controller) {
    controller.reveal(target, options)
    return
  }
  target.scrollIntoView?.({
    block: options.block ?? "nearest",
    behavior: options.smooth ? "smooth" : "auto",
  })
}

/* ------------------------------------------------------------------------ *
 * Send policy. Whether a newly streaming turn is "this device sent it": only
 * then does the feed jump to the latest and reserve the viewport for the
 * turn. A `remote-*` slot is another device's (or a background) stream
 * unless this device's own command send started it.
 * ------------------------------------------------------------------------ */

export const planPendingMessageSlide = (input: {
  pendingId: string
  localSend?: boolean
  composerFocused: boolean
}): { isRemote: boolean; slide: boolean } => {
  const isRemote = input.pendingId.startsWith("remote-") && !input.localSend
  return { isRemote, slide: !isRemote || !input.composerFocused }
}

/* ------------------------------------------------------------------------ *
 * Leave-and-return reading position. Opening Files/Settings/etc. unmounts
 * the transcript; coming back to the SAME feed resumes where the reader was
 * when they were mid-history. Selecting a chat clears it (useThreads).
 * ------------------------------------------------------------------------ */

let activeChatFeedKey: string | null = null
let chatSurfaceReturn: { key: string; position: ChatScrollPosition } | null =
  null

/** Identity of the mounted transcript, `${userID}:${kgID}:${threadId}`. */
export const setActiveChatFeedKey = (key: string | null) => {
  activeChatFeedKey = key
}

/** Must run synchronously before the surface signal changes. */
export const rememberChatSurfaceDeparture = () => {
  const key = activeChatFeedKey
  const controller = primaryController
  if (key === null || !controller || !controller.element.isConnected) {
    chatSurfaceReturn = null
    return
  }
  const metrics = controller.metrics()
  chatSurfaceReturn =
    !metrics.atLatest && metrics.maxScroll > 300
      ? { key, position: controller.capture() }
      : null
}

export const takeChatSurfaceReturn = (
  key: string
): ChatScrollPosition | null => {
  const remembered = chatSurfaceReturn
  chatSurfaceReturn = null
  return remembered?.key === key ? remembered.position : null
}

export const clearChatSurfaceReturn = () => {
  chatSurfaceReturn = null
}
