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
/** A message inside a turn (ChatMessage), and the list that holds the turns. */
const MESSAGE_SELECTOR = ".chat-message-row"
const LIST_SELECTOR = ".messages-list"
/** The bubble the reader sent, inside its turn (ChatMessage). */
const PROMPT_SELECTOR = ".chat-message-row.is-user"
/**
 * The share of the readable feed a lifted turn keeps for its reply. A prompt
 * too long to leave that much is held by its end instead of its start, so the
 * reply always begins on screen.
 */
export const LIFT_REPLY_SHARE = 0.4

/**
 * The strip at the top of the feed that a clear header floats over
 * (`scroll-padding-top` in ChatFeed.css); 0 where the feed starts below it.
 */
export const chatTopInset = (element: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(element).scrollPaddingTop) || 0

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

/** Maximum scrollable distance for a scroller. */
export const columnReverseMaxScroll = (
  scrollHeight: number,
  clientHeight: number
): number => Math.max(0, scrollHeight - clientHeight)

/** Clamp a native column-reverse scrollTop into [-maxScroll, 0]. */
export const clampColumnReverseScrollTop = (
  nativeTop: number,
  maxScroll: number
): number => Math.min(0, Math.max(-Math.max(0, maxScroll), nativeTop))

/**
 * Shift a column-reverse scrollTop by `delta` px (positive moves content up /
 * toward the latest message; negative moves content down / toward older
 * messages), clamped to [-maxScroll, 0].
 */
export const shiftColumnReverseScrollTop = (
  currentTop: number,
  delta: number,
  maxScroll: number
): number => clampColumnReverseScrollTop(currentTop + delta, maxScroll)

/**
 * True when `maxScroll` shrank (content shrank and/or viewport grew) and the
 * live column-reverse `scrollTop` is clamped at the new oldest edge
 * (`-nextMaxScroll`, within 1px for subpixel layout rounding). Requiring
 * `nextMaxScroll < prevMaxScroll` and `liveScrollTop < 0` rejects unchanged-
 * `maxScroll` WebKit/iOS rubber-band overscroll and non-scrollable feeds.
 */
export const isColumnReverseShrinkClamp = (
  prevMaxScroll: number,
  nextMaxScroll: number,
  liveScrollTop: number
): boolean =>
  nextMaxScroll < prevMaxScroll &&
  liveScrollTop < 0 &&
  -liveScrollTop >= nextMaxScroll - 1

export const readChatScroll = (el: HTMLElement): ChatScrollMetrics => {
  const scrollHeight = el.scrollHeight
  const clientHeight = el.clientHeight
  const scrollTop = el.scrollTop
  const maxScroll = columnReverseMaxScroll(scrollHeight, clientHeight)
  const fromLatest = Math.min(maxScroll, Math.max(0, -scrollTop))
  const fromOldest = Math.max(0, maxScroll - fromLatest)
  return {
    scrollTop,
    clientHeight,
    scrollHeight,
    maxScroll,
    fromLatest,
    fromOldest,
    atLatest: fromLatest <= AT_LATEST_TOLERANCE_PX,
    atOldest: maxScroll > 0 && fromOldest <= AT_OLDEST_TOLERANCE_PX,
  }
}

/** Native scrollTop that puts `fromLatest` px of content below the viewport. */
const nativeTopFor = (el: HTMLElement, fromLatest: number) =>
  clampColumnReverseScrollTop(
    -fromLatest,
    columnReverseMaxScroll(el.scrollHeight, el.clientHeight)
  )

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
  // the bottom edge is found by bisection.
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

/**
 * The first (top-most) row intersecting the viewport, matching CSS Scroll
 * Anchoring so an expanding/collapsing card lower in the viewport cannot
 * shift or push the anchor row offscreen.
 */
const topAnchorRow = (el: HTMLElement): HTMLElement | undefined => {
  const box = el.getBoundingClientRect()
  const rows = el.querySelectorAll<HTMLElement>(ROW_SELECTOR)
  let low = 0
  let high = rows.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (rows[middle].getBoundingClientRect().bottom > box.top + 1) {
      found = middle
      high = middle - 1
    } else {
      low = middle + 1
    }
  }
  const row = found >= 0 ? rows[found] : undefined
  return row && row.getBoundingClientRect().top < box.bottom - 1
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
   * reply grows below it, until the reader scrolls or asks to move. A prompt
   * too long to leave room for the reply shows its end instead.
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
  /** Notified after the controller's ResizeObserver handles a scroll/content resize. */
  onResize?: () => void
}

export interface RevealOptions {
  /**
   * "nearest" minimal scroll, "start" aligns top at `insetPx`, "center"
   * centres, but keeps the target's top at least `insetPx` below the view's.
   */
  block?: "nearest" | "center" | "start"
  insetPx?: number
  smooth?: boolean
}

/** The scroller's live height, read by the send buffer in ChatFeed.css. */
export const CHAT_VIEWPORT_HEIGHT_VAR = "--chat-viewport-height"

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
  /* The latest turn sizes its send buffer from the live viewport height
     (ChatFeed.css). It is measured here because a CSS size container on the
     scroller would stop Chromium from anchoring it: any layout that also
     touches something outside the feed (the composer's Stop button becoming
     Send as a reply finishes) then moves the reader by whatever the feed
     grew or shrank (DITTO-5196). */
  let publishedHeight = 0
  const publishViewportHeight = () => {
    const height = element.clientHeight
    if (height <= 0 || height === publishedHeight) return
    publishedHeight = height
    element.style.setProperty(CHAT_VIEWPORT_HEIGHT_VAR, `${height}px`)
  }
  publishViewportHeight()
  const reduced = () => options.reducedMotion?.() === true

  let lastClientHeight = element.clientHeight
  let viewportShrankSinceResizeObserver = false
  let lastScrollHeight = element.scrollHeight
  let lastMaxScroll = columnReverseMaxScroll(lastScrollHeight, lastClientHeight)
  let lastScrollTop = element.scrollTop
  let pinnedToLatest = readChatScroll(element).atLatest
  const syncPinnedToLatest = () => {
    pinnedToLatest = readChatScroll(element).atLatest
  }
  const syncGeometry = () => {
    lastScrollHeight = element.scrollHeight
    lastMaxScroll = columnReverseMaxScroll(
      lastScrollHeight,
      element.clientHeight
    )
    lastScrollTop = element.scrollTop
  }
  const shiftTop = (delta: number) =>
    shiftColumnReverseScrollTop(
      element.scrollTop,
      delta,
      columnReverseMaxScroll(element.scrollHeight, element.clientHeight)
    )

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
    syncGeometry()
  }

  const shouldSmooth = (target: number, requested?: boolean) =>
    requested === true &&
    !reduced() &&
    Math.abs(element.scrollTop - target) <=
      element.clientHeight * SMOOTH_MAX_VIEWPORTS

  /* Lifted. A send gives its turn a compact CSS buffer so short replies sit
     comfortably in context without emptying the viewport. The scroller's
     origin is the bottom, so once a longer reply outgrows the viewport,
     staying at the origin would carry the prompt up and out of view: the feed
     would follow the stream. While lifted, a growth that moves the turn's top
     above its place (`liftedTop`: its inset, or higher for a prompt so long
     that its reply would start off screen) is answered here, before paint, by
     scrolling up the same amount via the shared column-reverse clamp. A finger, wheel, key or
     pointer on the feed ends it, as does any other request (Jump to latest, a
     thread opening, a restore), or a viewport shrink (such as opening a mobile
     keyboard) while pinned to the latest message. */
  let lifted: { row: HTMLElement | null; turnKey?: string } | null = null
  let liftListenersAttached = false
  let cumulativeKeyboardShrinkPx = 0
  let lastShrinkAt = 0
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
  const endLift = () => {
    lifted = null
    cumulativeKeyboardShrinkPx = 0
    lastShrinkAt = 0
    viewportShrankSinceResizeObserver = false
    if (liftListenersAttached) {
      liftListenersAttached = false
      for (const type of userMoves)
        element.removeEventListener(type, onUserMove)
    }
  }
  /** Where the lifted turn's top edge belongs, from the top of the feed. */
  const liftedTop = (row: HTMLElement) => {
    const inset = LIFT_TOP_INSET_PX + chatTopInset(element)
    const prompt = row.querySelector<HTMLElement>(PROMPT_SELECTOR)
    if (!prompt) return inset
    const promptEnd =
      prompt.getBoundingClientRect().bottom - row.getBoundingClientRect().top
    const replyRoom = (element.clientHeight - inset) * LIFT_REPLY_SHARE
    return Math.min(inset, element.clientHeight - replyRoom - promptEnd)
  }
  const holdLift = (contentShrank = false) => {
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
    const drift =
      liftedTop(row) -
      (row.getBoundingClientRect().top - element.getBoundingClientRect().top)
    // Hold the lifted prompt in place as the reply grows, and also
    // when content inside the lifted turn shrinks (e.g. a tool card collapsing
    // at stream end) while already scrolled up — never during growth chunks,
    // where native overflow-anchor already holds the prompt.
    if (
      drift > 0.5 ||
      (contentShrank && drift < -0.5 && element.scrollTop < 0)
    ) {
      const target = shiftTop(-drift)
      if (Math.abs(target - element.scrollTop) > 0.5) {
        write(target, "lift")
        syncPinnedToLatest()
      }
    }
  }

  /* Anchoring: WebKit has no native scroll anchoring, so a reader above the
     origin needs every content resize anchored here; Chromium handles
     in-bounds resizes via `overflow-anchor: auto`, EXCEPT when content shrinks
     past |scrollTop| (`isColumnReverseShrinkClamp`), which forces both engines
     to clamp scrollTop to `-newMaxScroll` (the top of loaded history) and
     aborts native anchoring. Keep the block being read (inside the top-most
     visible row) at the same distance from the viewport's bottom edge.

     Only the ResizeObserver corrects; the scroll handler only re-records (and
     leaves the pre-clamp anchor untouched when a shrink-clamp scroll event
     arrives before the observer). A scrollTop write while iOS is coasting
     cancels the fling (measured in the simulator: a flick that coasts 530px
     stopped dead at the first write), so growth during a finger or a coast is
     left to move the text and the hold resumes once the feed is still. */
  const hasNativeAnchoring = supportsNativeAnchoring()
  let scrollAnchor: {
    row: HTMLElement
    rowTop: number
    node: HTMLElement
    nodeTop: number
  } | null = null
  let resizeObserver: ResizeObserver | undefined
  const rememberScrollAnchor = () => {
    if (readChatScroll(element).atLatest) {
      scrollAnchor = null
      return
    }
    const row = topAnchorRow(element)
    if (!row) {
      scrollAnchor = null
      return
    }
    const rowTop = topFromBottom(element, row)
    // Native-anchoring engines (Chromium) only need the row top for shrink-clamp
    // recovery, avoiding inner-node DOM traversal on scroll.
    const node = hasNativeAnchoring ? row : fallbackAnchorNode(element, row)
    scrollAnchor = {
      row,
      rowTop,
      node,
      nodeTop: node === row ? rowTop : topFromBottom(element, node),
    }
  }
  const restoreScrollAnchor = (shrinkClamped: boolean) => {
    // Lifted owns the position while the turn grows or collapses.
    if (lifted) return
    const anchor = scrollAnchor
    if (!anchor || !anchor.row.isConnected) {
      rememberScrollAnchor()
      return
    }
    if (!shrinkClamped && readChatScroll(element).atLatest) {
      scrollAnchor = null
      return
    }
    // On a shrink clamp, anchor on the row's top edge so a collapsed card
    // inside the same row cannot drag an inner block below it.
    const drift =
      !shrinkClamped && anchor.node.isConnected
        ? anchor.nodeTop - topFromBottom(element, anchor.node)
        : anchor.rowTop - topFromBottom(element, anchor.row)
    const target = shiftTop(drift)
    if (Math.abs(target - element.scrollTop) > 0.5) {
      write(target, "anchor-fallback")
    }
    rememberScrollAnchor()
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

  /* The message box growing (a reply quote, a longer draft) covers the end of
     the chat: on desktop it shrinks the feed, on phones it rises over it and
     the list's bottom padding grows instead. A reader at the origin moves up
     with the box, but one resting just above it, as after a long prompt, is
     anchored by the browser and the box slides over the answer. While the end
     of the newest message was on screen, keep the reader at the same distance
     from the latest instead (DITTO-5330). Further up, the text being read
     stays where it is. */
  const keepEndInView = (clearanceGrowth = 0) => {
    if (lastScrollTop >= 0) return false
    const rows = content.querySelectorAll<HTMLElement>(MESSAGE_SELECTOR)
    const last = rows[rows.length - 1]
    if (!last) return false
    const belowLast =
      content.getBoundingClientRect().bottom -
      last.getBoundingClientRect().bottom -
      clearanceGrowth
    if (-lastScrollTop > belowLast + 1) return false
    // Past the tolerance, anchoring holds the reader as the reply grows, and a
    // lift would only pull the turn back down behind the box.
    if (lifted && !pinnedToLatest) endLift()
    const target = nativeTopFor(element, -lastScrollTop)
    if (Math.abs(target - element.scrollTop) > 0.5) write(target, "latest")
    syncPinnedToLatest()
    rememberScrollAnchor()
    return true
  }
  /** The list's bottom padding: the room a phone's message box rises over. */
  const readClearance = () => {
    const list = content.querySelector<HTMLElement>(LIST_SELECTOR)
    return list
      ? Number.parseFloat(getComputedStyle(list).paddingBottom) || 0
      : 0
  }
  let lastClearance = readClearance()
  const handleClearanceGrowth = () => {
    const clearance = readClearance()
    const growth = clearance - lastClearance
    lastClearance = clearance
    return growth > 0.5 && keepEndInView(growth)
  }

  const handleViewportResize = () => {
    const nextHeight = element.clientHeight
    const shrinkPx =
      lastClientHeight > 0 && nextHeight > 0 ? lastClientHeight - nextHeight : 0
    lastClientHeight = nextHeight
    if (shrinkPx < 0) {
      cumulativeKeyboardShrinkPx = 0
      lastShrinkAt = 0
      viewportShrankSinceResizeObserver = false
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
        scrollAnchor = null
        if (element.scrollTop !== 0) write(0, "latest")
        pinnedToLatest = true
        return true
      }
      return keepEndInView()
    }
    if (shrinkPx > 0 && keepEndInView()) return true
    syncPinnedToLatest()
    return false
  }

  const onScroll = () => {
    if (
      lastClientHeight > 0 &&
      element.clientHeight > 0 &&
      element.clientHeight < lastClientHeight
    ) {
      if (handleViewportResize()) {
        return
      }
      // TLA+ counterexample: Init -> liftLatestAction -> mobileKeyboardShrinkScrollFirst -> runResizeObserver.
      // When scroll fires before ResizeObserver on a sub-threshold viewport shrink,
      // handleViewportResize already updated lastClientHeight; remember the shrink so
      // the upcoming ResizeObserver pass skips holdLift.
      if (resizeObserver) viewportShrankSinceResizeObserver = true
    }
    // A forced layout can deliver this scroll before the observer runs.
    if (element.scrollHeight > lastScrollHeight && handleClearanceGrowth())
      return
    const nextMaxScroll = columnReverseMaxScroll(
      element.scrollHeight,
      element.clientHeight
    )
    // Preserve the pre-clamp anchor and geometry when a shrink or viewport
    // growth clamps the live scrollTop to `-nextMaxScroll` and fires `scroll`
    // before ResizeObserver. Only defer when an observer exists to recover.
    if (
      resizeObserver &&
      isColumnReverseShrinkClamp(
        lastMaxScroll,
        nextMaxScroll,
        element.scrollTop
      )
    ) {
      return
    }
    // On native-anchoring engines, pure streaming growth below the fold shifts
    // scrollTop by `-growth` while keeping the remembered anchor row at the
    // same viewport offset, so skip layout reads. If the user also scrolled in
    // the same frame, the deltas will not match and the anchor refreshes.
    const growth = element.scrollHeight - lastScrollHeight
    const anchoredGrowth =
      growth > 0 && Math.abs(lastScrollTop - element.scrollTop - growth) <= 1
    const streamingGrowthOnNative =
      hasNativeAnchoring &&
      anchoredGrowth &&
      scrollAnchor?.row.isConnected === true
    const previousScrollHeight = lastScrollHeight
    syncPinnedToLatest()
    syncGeometry()
    // If a lifted turn shrinks and a non-clamping scroll event fires before
    // ResizeObserver, keep the prior height until the observer runs holdLift.
    if (lifted && resizeObserver && element.scrollHeight < previousScrollHeight)
      lastScrollHeight = previousScrollHeight
    if (!streamingGrowthOnNative) rememberScrollAnchor()
  }
  element.addEventListener("scroll", onScroll, { passive: true })
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      publishViewportHeight()
      const nextClientHeight = element.clientHeight
      const nextScrollHeight = element.scrollHeight
      const viewportShrank =
        viewportShrankSinceResizeObserver ||
        (lastClientHeight > 0 &&
          nextClientHeight > 0 &&
          nextClientHeight < lastClientHeight)
      viewportShrankSinceResizeObserver = false
      const contentShrank = nextScrollHeight < lastScrollHeight
      if (!handleViewportResize() && !handleClearanceGrowth()) {
        if (lifted) {
          // Shrinking the viewport (e.g. opening the mobile keyboard) must not
          // trigger lift to pull the reader away from the bottom.
          if (!viewportShrank) holdLift(contentShrank)
        } else {
          const shrinkClamped = isColumnReverseShrinkClamp(
            lastMaxScroll,
            columnReverseMaxScroll(nextScrollHeight, nextClientHeight),
            element.scrollTop
          )
          if (!hasNativeAnchoring || shrinkClamped) {
            restoreScrollAnchor(shrinkClamped)
          }
        }
        syncPinnedToLatest()
      }
      syncGeometry()
      options.onResize?.()
    })
    resizeObserver.observe(content)
    resizeObserver.observe(element)
  }

  const controller: ChatScrollController = {
    element,
    metrics: () => readChatScroll(element),
    toLatest: ({ smooth, reason = "latest" } = {}) => {
      restoreRun += 1
      endLift()
      scrollAnchor = null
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
      rememberScrollAnchor()
    },
    reveal: (target, { block = "nearest", insetPx = 0, smooth } = {}) => {
      if (!element.contains(target)) return
      restoreRun += 1
      endLift()
      const box = element.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      const boxTop = box.top + chatTopInset(element)
      // Positive moves the content up, in column-reverse as in normal flow.
      let delta = 0
      if (block === "start") delta = rect.top - (boxTop + insetPx)
      else if (block === "center")
        // Centring a target taller than the view would hide its start.
        delta = Math.min(
          rect.top + rect.height / 2 - (boxTop + box.bottom) / 2,
          rect.top - (boxTop + insetPx)
        )
      else if (rect.top < boxTop) delta = rect.top - boxTop
      else if (rect.bottom > box.bottom)
        delta = Math.min(rect.bottom - box.bottom, rect.top - boxTop)
      if (Math.abs(delta) < 1) return
      const top = shiftTop(delta)
      if (top === element.scrollTop) return
      write(top, "reveal", shouldSmooth(top, smooth))
      syncPinnedToLatest()
      rememberScrollAnchor()
    },
    liftLatest: (turnKey) => {
      // TLA+ counterexample: Init -> startRestore -> liftLatestAction -> runRestoreRaf.
      // Cancel any in-flight restore RAF loop before taking scroll ownership.
      restoreRun += 1
      lifted = { row: null, turnKey }
      cumulativeKeyboardShrinkPx = 0
      lastShrinkAt = 0
      // TLA+ counterexample: Init -> mobileKeyboardShrinkScrollFirst -> viewportGrowsBack -> liftLatestAction -> mobileKeyboardShrinkScrollFirst -> runResizeObserver.
      // Refresh lastClientHeight so a post-send keyboard shrink is measured from the current viewport.
      lastClientHeight = element.clientHeight
      viewportShrankSinceResizeObserver = false
      if (!liftListenersAttached) {
        liftListenersAttached = true
        for (const type of userMoves)
          element.addEventListener(type, onUserMove, { passive: true })
      }
      holdLift(false)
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
            const target = shiftTop(
              position.anchor.fromBottom - rowFromBottom(element, row)
            )
            if (Math.abs(target - element.scrollTop) > 0.5)
              write(target, "restore")
            syncPinnedToLatest()
            rememberScrollAnchor()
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
      resizeObserver?.disconnect()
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
  const applyInset = options.block === "start" && Boolean(options.insetPx)
  const prevMarginTop = applyInset ? target.style.scrollMarginTop : ""
  if (applyInset) target.style.scrollMarginTop = `${options.insetPx}px`
  try {
    target.scrollIntoView?.({
      block: options.block ?? "nearest",
      behavior: options.smooth ? "smooth" : "auto",
    })
  } finally {
    if (applyInset) target.style.scrollMarginTop = prevMarginTop
  }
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
