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
// Used to choose above or below before the card has measured itself.
const ESTIMATED_HEIGHT_PX = 84

export const INLINE_LINK_SELECTOR = "a.chat-inline-link[data-inline-link-url]"

interface OpenLink {
  anchor: HTMLAnchorElement
  url: string
  label?: string
}

interface Placement {
  left: number
  width: number
  top?: number
  bottom?: number
}

/**
 * Exported for tests: where the card sits for a link at `rect`. Below the
 * link when it fits, otherwise above; always inside the viewport gutters.
 */
export function placeInlineLinkPreview(
  rect: Pick<DOMRect, "left" | "top" | "bottom">,
  viewport: { width: number; height: number }
): Placement {
  const width = Math.min(MAX_WIDTH_PX, viewport.width - VIEWPORT_GUTTER_PX * 2)
  const left = Math.max(
    VIEWPORT_GUTTER_PX,
    Math.min(rect.left, viewport.width - VIEWPORT_GUTTER_PX - width)
  )
  const spaceBelow = viewport.height - rect.bottom
  if (spaceBelow >= ESTIMATED_HEIGHT_PX + ANCHOR_GAP_PX + VIEWPORT_GUTTER_PX) {
    return { left, width, top: rect.bottom + ANCHOR_GAP_PX }
  }
  return { left, width, bottom: viewport.height - rect.top + ANCHOR_GAP_PX }
}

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
  let openTimer: ReturnType<typeof setTimeout> | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let longPressTimer: ReturnType<typeof setTimeout> | undefined
  let pressOrigin: { x: number; y: number } | null = null
  let swallowClickOn: HTMLAnchorElement | null = null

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
  }

  const show = (anchor: HTMLAnchorElement) => {
    clearOpenTimer()
    clearCloseTimer()
    const url = anchor.dataset.inlineLinkUrl
    if (!url || !anchor.isConnected) return
    setPlacement(
      placeInlineLinkPreview(anchor.getBoundingClientRect(), {
        width: window.innerWidth,
        height: window.innerHeight,
      })
    )
    setOpen({ anchor, url, label: anchor.dataset.linkPreviewLabel })
  }

  const hide = () => {
    clearOpenTimer()
    clearCloseTimer()
    setOpen(null)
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
      if (event.pointerType === "mouse") return
      const anchor = linkFromTarget(event.target)
      if (!anchor) return
      clearLongPress()
      swallowClickOn = null
      pressOrigin = { x: event.clientX, y: event.clientY }
      longPressTimer = setTimeout(() => {
        longPressTimer = undefined
        pressOrigin = null
        swallowClickOn = anchor
        triggerHaptic(HapticPattern.Light)
        show(anchor)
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

    // Suppress the system link menu on a long press; the card replaces it.
    const onContextMenu = (event: MouseEvent) => {
      if (swallowClickOn && linkFromTarget(event.target) === swallowClickOn)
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
    container.addEventListener("pointercancel", clearLongPress)
    container.addEventListener("click", onClickCapture, true)
    container.addEventListener("contextmenu", onContextMenu)
    container.addEventListener("error", onImageError, true)

    // Anything that moves the link away from the card, or a press elsewhere,
    // closes it.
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
      hide()
      if (anchor && panel?.contains(document.activeElement)) anchor.focus()
    }
    const onScroll = (event: Event) => {
      if (!open()) return
      if (event.target instanceof Node && panel?.contains(event.target)) return
      hide()
    }
    document.addEventListener("pointerdown", onOutsidePointerDown, true)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", hide)

    return () => {
      container.removeEventListener("pointerover", onPointerOver)
      container.removeEventListener("pointerout", onPointerOut)
      container.removeEventListener("focusin", onFocusIn)
      container.removeEventListener("focusout", onFocusOut)
      container.removeEventListener("pointerdown", onPointerDown)
      container.removeEventListener("pointermove", onPointerMove)
      container.removeEventListener("pointerup", clearLongPress)
      container.removeEventListener("pointercancel", clearLongPress)
      container.removeEventListener("click", onClickCapture, true)
      container.removeEventListener("contextmenu", onContextMenu)
      container.removeEventListener("error", onImageError, true)
      document.removeEventListener("pointerdown", onOutsidePointerDown, true)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", hide)
    }
  })

  onCleanup(() => {
    clearOpenTimer()
    clearCloseTimer()
    clearLongPress()
  })

  return (
    <Show when={open()}>
      {(link) => (
        <Portal>
          <div
            ref={(element) => {
              panel = element
            }}
            class="inline-link-preview-popover"
            data-testid="inline-link-preview"
            role="group"
            aria-label={link().label ?? link().url}
            style={{
              left: `${placement()?.left ?? 0}px`,
              width: `${placement()?.width ?? MAX_WIDTH_PX}px`,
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
