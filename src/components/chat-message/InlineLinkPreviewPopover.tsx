import { createSignal, onCleanup, onSettled, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { LinkPreviewCard } from "@/components/chat-message/LinkPreviewCard"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

// Hover intent: a pointer passing over a link on its way somewhere else
// should not flash a card.
const OPEN_DELAY_MS = 350
// Long enough to cross the gap from the link into the card.
const CLOSE_DELAY_MS = 220
const LONG_PRESS_MS = 480
const LONG_PRESS_MOVE_PX = 8
const VIEWPORT_GUTTER_PX = 8
const ANCHOR_GAP_PX = 6
const MAX_WIDTH_PX = 380
// Used to choose above or below before the card has measured itself; the
// card is re-placed with its real height once it renders.
const ESTIMATED_HEIGHT_PX = 84
// Less room than this on both sides and the card overlays the link instead.
const MIN_USABLE_HEIGHT_PX = 56

export const INLINE_LINK_SELECTOR = "a.chat-inline-link[data-inline-link-url]"

interface OpenLink {
  anchor: HTMLAnchorElement
  url: string
  label?: string
}

interface Placement {
  left: number
  width: number
  /** The card scrolls inside this when neither side fits it whole. */
  maxHeight: number
  top?: number
  bottom?: number
}

/**
 * Exported for tests: where a card `height` tall sits for a link at `rect`.
 * Below the link when it fits, otherwise above when that fits, otherwise on
 * the roomier side with its height capped; always inside the viewport
 * gutters.
 */
export function placeInlineLinkPreview(
  rect: Pick<DOMRect, "left" | "top" | "bottom">,
  viewport: { width: number; height: number },
  height = ESTIMATED_HEIGHT_PX
): Placement {
  const width = Math.min(MAX_WIDTH_PX, viewport.width - VIEWPORT_GUTTER_PX * 2)
  const left = Math.max(
    VIEWPORT_GUTTER_PX,
    Math.min(rect.left, viewport.width - VIEWPORT_GUTTER_PX - width)
  )
  const roomBelow =
    viewport.height - rect.bottom - ANCHOR_GAP_PX - VIEWPORT_GUTTER_PX
  const roomAbove = rect.top - ANCHOR_GAP_PX - VIEWPORT_GUTTER_PX
  // A link taller than the screen leaves no usable room on either side:
  // overlay it, pinned inside the viewport.
  if (Math.max(roomBelow, roomAbove) < MIN_USABLE_HEIGHT_PX) {
    const maxHeight = viewport.height - VIEWPORT_GUTTER_PX * 2
    return {
      left,
      width,
      maxHeight,
      top: Math.max(
        VIEWPORT_GUTTER_PX,
        Math.min(
          rect.bottom + ANCHOR_GAP_PX,
          viewport.height - VIEWPORT_GUTTER_PX - Math.min(height, maxHeight)
        )
      ),
    }
  }
  const below = roomBelow >= height || roomBelow >= roomAbove
  if (below) {
    return {
      left,
      width,
      maxHeight: Math.max(0, roomBelow),
      top: rect.bottom + ANCHOR_GAP_PX,
    }
  }
  return {
    left,
    width,
    maxHeight: Math.max(0, roomAbove),
    bottom: viewport.height - rect.top + ANCHOR_GAP_PX,
  }
}

let popoverIds = 0

const linkFromTarget = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLAnchorElement>(INLINE_LINK_SELECTOR)
    : null

/**
 * The preview for favicon links inside chat prose. One per rendered message:
 * it listens on the message's markdown container and shows the full link
 * preview card (title, description, domain, Copy) for the link under the
 * pointer, focused from the keyboard, or long-pressed on touch. Clicking a
 * link still just opens it.
 */
export function InlineLinkPreviewPopover(props: {
  container: () => HTMLElement | undefined
}) {
  const [open, setOpen] = createSignal<OpenLink | null>(null)
  const [placement, setPlacement] = createSignal<Placement | null>(null)
  let panel: HTMLDivElement | undefined
  const panelId = `inline-link-preview-${++popoverIds}`
  let openTimer: ReturnType<typeof setTimeout> | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let longPressTimer: ReturnType<typeof setTimeout> | undefined
  let pressOrigin: { x: number; y: number } | null = null
  let pressAnchor: HTMLAnchorElement | null = null
  let swallowClickOn: HTMLAnchorElement | null = null
  // The link Escape just returned focus to: that focus must not reopen it.
  let refocusedAnchor: HTMLAnchorElement | null = null

  const clearOpenTimer = () => {
    if (openTimer) clearTimeout(openTimer)
    openTimer = undefined
  }
  const clearCloseTimer = () => {
    if (closeTimer) clearTimeout(closeTimer)
    closeTimer = undefined
  }
  const clearLongPress = () => {
    if (longPressTimer) clearTimeout(longPressTimer)
    longPressTimer = undefined
    pressOrigin = null
    pressAnchor = null
  }

  const place = (anchor: HTMLAnchorElement, height?: number) =>
    setPlacement(
      placeInlineLinkPreview(
        anchor.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        height
      )
    )

  /** Opens the card for `anchor`; false when there is nothing to open. */
  const show = (anchor: HTMLAnchorElement): boolean => {
    clearOpenTimer()
    clearCloseTimer()
    const url = anchor.dataset.inlineLinkUrl
    if (!url || !anchor.isConnected) return false
    place(anchor)
    const previous = open()?.anchor
    if (previous && previous !== anchor)
      previous.removeAttribute("aria-describedby")
    // The card is portaled to <body>; this keeps it announced with its link.
    anchor.setAttribute("aria-describedby", panelId)
    setOpen({ anchor, url, label: anchor.dataset.linkPreviewLabel })
    attachGlobals()
    return true
  }

  // Keep the card on its link with its real height: it grows when the
  // preview loads, and the message can reflow (streaming above, a width
  // change) without any scroll.
  let resizeObserver: ResizeObserver | undefined
  const reposition = () => {
    const link = open()
    if (!link) return
    if (!link.anchor.isConnected) {
      hide()
      return
    }
    place(link.anchor, panel?.offsetHeight || undefined)
  }
  const observePanel = (element: HTMLDivElement) => {
    panel = element
    resizeObserver?.disconnect()
    if (typeof ResizeObserver !== "function") return
    resizeObserver = new ResizeObserver(reposition)
    resizeObserver.observe(element)
    const container = props.container()
    if (container) resizeObserver.observe(container)
  }

  const hide = () => {
    clearOpenTimer()
    clearCloseTimer()
    resizeObserver?.disconnect()
    resizeObserver = undefined
    open()?.anchor.removeAttribute("aria-describedby")
    detachGlobals()
    setOpen(null)
  }

  // Page-wide listeners exist only while a card is open, so a long chat
  // does not carry one set per message. Anything that moves the link away
  // from the card, or a press elsewhere, closes it.
  const onOutsidePointerDown = (event: PointerEvent) => {
    if (!open()) return
    const target = event.target
    if (target instanceof Node && panel?.contains(target)) return
    if (linkFromTarget(target) === open()?.anchor) return
    hide()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // From a focused link, ArrowDown moves into the card so Copy is
    // reachable from the keyboard.
    if (
      event.key === "ArrowDown" &&
      open() &&
      document.activeElement === open()?.anchor
    ) {
      const first = panel?.querySelector<HTMLElement>("a, button")
      if (first) {
        event.preventDefault()
        first.focus()
      }
      return
    }
    if (event.key !== "Escape" || !open()) return
    const anchor = open()?.anchor
    // Read before hiding: the panel leaves the DOM with the card.
    const focusInPanel = !!panel?.contains(document.activeElement)
    hide()
    if (anchor && focusInPanel) {
      refocusedAnchor = anchor
      anchor.focus()
    }
  }
  const onScroll = (event: Event) => {
    if (!open()) return
    if (event.target instanceof Node && panel?.contains(event.target)) return
    hide()
  }
  let globalsAttached = false
  const attachGlobals = () => {
    if (globalsAttached) return
    globalsAttached = true
    document.addEventListener("pointerdown", onOutsidePointerDown, true)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", hide)
  }
  const detachGlobals = () => {
    if (!globalsAttached) return
    globalsAttached = false
    document.removeEventListener("pointerdown", onOutsidePointerDown, true)
    document.removeEventListener("keydown", onKeyDown)
    window.removeEventListener("scroll", onScroll, true)
    window.removeEventListener("resize", hide)
  }

  const scheduleHide = () => {
    clearOpenTimer()
    if (!open() || closeTimer) return
    closeTimer = setTimeout(hide, CLOSE_DELAY_MS)
  }

  onSettled(() => {
    const container = props.container()
    if (!container) return

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return
      const anchor = linkFromTarget(event.target)
      if (!anchor) return
      clearCloseTimer()
      if (open()?.anchor === anchor) return
      clearOpenTimer()
      // Moving between links while a card is open swaps it straight away.
      if (open()) {
        show(anchor)
        return
      }
      openTimer = setTimeout(() => show(anchor), OPEN_DELAY_MS)
    }

    const onPointerOut = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return
      const anchor = linkFromTarget(event.target)
      if (!anchor) return
      const next = event.relatedTarget
      if (
        next instanceof Node &&
        (anchor.contains(next) || panel?.contains(next))
      )
        return
      if (open()) scheduleHide()
      else clearOpenTimer()
    }

    const onFocusIn = (event: FocusEvent) => {
      const anchor = linkFromTarget(event.target)
      if (anchor && anchor === refocusedAnchor) {
        refocusedAnchor = null
        return
      }
      if (!anchor || !anchor.matches(":focus-visible")) return
      show(anchor)
    }

    const onFocusOut = (event: FocusEvent) => {
      if (!linkFromTarget(event.target)) return
      const next = event.relatedTarget
      if (next instanceof Node && panel?.contains(next)) return
      scheduleHide()
    }

    // Touch: a long press opens the card (a tap still opens the link).
    const onPointerDown = (event: PointerEvent) => {
      // Any new press starts clean: only the click ending the long press
      // that opened the card is swallowed.
      swallowClickOn = null
      if (event.pointerType === "mouse") return
      const anchor = linkFromTarget(event.target)
      if (!anchor) return
      clearLongPress()
      pressOrigin = { x: event.clientX, y: event.clientY }
      pressAnchor = anchor
      longPressTimer = setTimeout(() => {
        longPressTimer = undefined
        pressOrigin = null
        pressAnchor = null
        if (!show(anchor)) return
        swallowClickOn = anchor
        triggerHaptic(HapticPattern.Light)
      }, LONG_PRESS_MS)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!pressOrigin) return
      if (
        Math.abs(event.clientX - pressOrigin.x) > LONG_PRESS_MOVE_PX ||
        Math.abs(event.clientY - pressOrigin.y) > LONG_PRESS_MOVE_PX
      )
        clearLongPress()
    }

    // The click that ends a long press must not also open the link.
    const onClickCapture = (event: MouseEvent) => {
      const anchor = linkFromTarget(event.target)
      if (anchor && anchor === swallowClickOn) {
        event.preventDefault()
        event.stopPropagation()
      }
      swallowClickOn = null
    }

    // Suppress the system link menu on a long press, including one the
    // browser raises before the timer fires; the card replaces it.
    const onContextMenu = (event: MouseEvent) => {
      const anchor = linkFromTarget(event.target)
      if (anchor && (anchor === swallowClickOn || anchor === pressAnchor))
        event.preventDefault()
    }

    // A favicon that fails to load tries its parent domain's once, then is
    // hidden rather than shown broken.
    const onImageError = (event: Event) => {
      const target = event.target
      if (
        !(target instanceof HTMLImageElement) ||
        !target.classList.contains("chat-inline-link-favicon")
      )
        return
      const fallback = target.dataset.fallbackSrc
      if (fallback) {
        delete target.dataset.fallbackSrc
        target.src = fallback
        return
      }
      target.classList.add("is-broken")
    }

    container.addEventListener("pointerover", onPointerOver)
    container.addEventListener("pointerout", onPointerOut)
    container.addEventListener("focusin", onFocusIn)
    container.addEventListener("focusout", onFocusOut)
    container.addEventListener("pointerdown", onPointerDown)
    container.addEventListener("pointermove", onPointerMove)
    container.addEventListener("pointerup", clearLongPress)
    // A cancelled press is followed by no click, so nothing is left to swallow.
    const onPointerCancel = () => {
      clearLongPress()
      swallowClickOn = null
    }
    container.addEventListener("pointercancel", onPointerCancel)
    container.addEventListener("click", onClickCapture, true)
    container.addEventListener("contextmenu", onContextMenu)
    container.addEventListener("error", onImageError, true)

    return () => {
      container.removeEventListener("pointerover", onPointerOver)
      container.removeEventListener("pointerout", onPointerOut)
      container.removeEventListener("focusin", onFocusIn)
      container.removeEventListener("focusout", onFocusOut)
      container.removeEventListener("pointerdown", onPointerDown)
      container.removeEventListener("pointermove", onPointerMove)
      container.removeEventListener("pointerup", clearLongPress)
      container.removeEventListener("pointercancel", onPointerCancel)
      container.removeEventListener("click", onClickCapture, true)
      container.removeEventListener("contextmenu", onContextMenu)
      container.removeEventListener("error", onImageError, true)
    }
  })

  onCleanup(() => {
    open()?.anchor.removeAttribute("aria-describedby")
    detachGlobals()
    clearOpenTimer()
    clearCloseTimer()
    clearLongPress()
    resizeObserver?.disconnect()
  })

  return (
    <Show when={open()}>
      {(link) => (
        <Portal>
          <div
            ref={observePanel}
            class="inline-link-preview-popover"
            id={panelId}
            data-testid="inline-link-preview"
            role="group"
            aria-label={link().label ?? link().url}
            style={{
              left: `${placement()?.left ?? 0}px`,
              width: `${placement()?.width ?? MAX_WIDTH_PX}px`,
              "max-height": `${placement()?.maxHeight ?? ESTIMATED_HEIGHT_PX}px`,
              top:
                placement()?.top !== undefined
                  ? `${placement()!.top}px`
                  : undefined,
              bottom:
                placement()?.bottom !== undefined
                  ? `${placement()!.bottom}px`
                  : undefined,
            }}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") clearCloseTimer()
            }}
            onPointerLeave={(event) => {
              if (event.pointerType !== "mouse") return
              const next = event.relatedTarget
              if (next instanceof Node && link().anchor.contains(next)) return
              scheduleHide()
            }}
            onFocusOut={(event) => {
              const next = event.relatedTarget
              if (next instanceof Node && panel?.contains(next)) return
              if (next === link().anchor) return
              scheduleHide()
            }}
          >
            <LinkPreviewCard url={link().url} label={link().label} />
          </div>
        </Portal>
      )}
    </Show>
  )
}

export default InlineLinkPreviewPopover
