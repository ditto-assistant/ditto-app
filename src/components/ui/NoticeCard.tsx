import { X } from "lucide-solid"
import { createSignal, onSettled, Show } from "solid-js"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

/** How far, in px, a card must travel sideways before letting go dismisses it. */
const SWIPE_DISMISS_DISTANCE = 80
/** A quick flick dismisses even when it travelled less (px per ms). */
const SWIPE_DISMISS_VELOCITY = 0.5
/** Movement below this is a tap, so the buttons inside still click. */
const SWIPE_START = 8

/** Space kept between a docked card and the top of the composer. */
const DOCK_GAP = 8
/** The corner cards sit this far from the right edge of the screen. */
const CORNER_INSET = 16

let docked = 0
let stopDocking: (() => void) | undefined

/**
 * While any corner card shows, publish how far the composer's top edge sits
 * above the bottom of the screen (--ditto-composer-clearance), so the cards
 * dock right on top of it at whatever height it has: one line, a long draft,
 * or the context row. global.css and UpdateNotification read it. Without a
 * composer on screen the variable is unset and the cards use their fallback.
 */
function dockAboveComposer(): () => void {
  docked++
  if (docked === 1) {
    const root = document.documentElement
    let observed: Element | null = null
    // Coalesced to one layout read a frame: a streaming reply mutates the
    // DOM many times a second.
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    // Absent in some test DOMs; window resizes and DOM changes still re-dock.
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(schedule)
    const measure = () => {
      // The shell gives the composer's top edge (including the row of
      // controls above the input on a phone); its frame, the visible box,
      // gives how far right it reaches. The shell spans the whole column.
      const composer = document.querySelector(".composer-shell-root")
      if (composer !== observed) {
        if (observed) resize?.unobserve(observed)
        if (composer) resize?.observe(composer)
        observed = composer
      }
      const shell = composer?.getBoundingClientRect()
      const frame = composer
        ?.querySelector(".v2-composer-frame")
        ?.getBoundingClientRect()
      const rect = shell && {
        top: shell.top,
        right: frame?.right ?? shell.right,
      }
      // The corner cards' column: 16px from the right, up to 24rem wide.
      const cardLeft =
        window.innerWidth - CORNER_INSET - Math.min(384, window.innerWidth - 32)
      // No composer, or one that ends left of the cards' column (a wide
      // screen): the cards keep to the corner.
      if (!rect || rect.top <= 0 || rect.right <= cardLeft - DOCK_GAP) {
        root.style.removeProperty("--ditto-composer-clearance")
        return
      }
      root.style.setProperty(
        "--ditto-composer-clearance",
        `${Math.round(window.innerHeight - rect.top + DOCK_GAP)}px`
      )
    }
    // The composer can mount, unmount or move (keyboard, surface change)
    // while a card shows; a cheap re-measure on each of those keeps it docked.
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { childList: true, subtree: true })
    window.addEventListener("resize", schedule)
    window.visualViewport?.addEventListener("resize", schedule)
    measure()
    stopDocking = () => {
      resize?.disconnect()
      mutations.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", schedule)
      window.visualViewport?.removeEventListener("resize", schedule)
      root.style.removeProperty("--ditto-composer-clearance")
    }
  }
  return () => {
    docked--
    if (docked === 0) {
      stopDocking?.()
      stopDocking = undefined
    }
  }
}

type NoticeCardProps = {
  icon: JSX.Element
  message: JSX.Element
  /** The card's one action, a small (size="sm") button. */
  children?: JSX.Element
  /** Draws a × that closes the card; its label names what closing means. */
  onClose?: () => void
  closeLabel?: string
  class?: string
  /**
   * When set, the card can be swiped sideways (right, or left) to dismiss.
   * Sonner already dismisses a bottom toast swiped down; this adds the
   * sideways gesture people expect of a corner card.
   */
  onSwipeDismiss?: () => void
  testId?: string
}

/**
 * The corner card shared by the app update prompt and the "Added to …" notice:
 * one compact row (icon, up to two lines of text, one action, a ×), docked
 * just above the composer, so it covers as little of the conversation as it
 * can. Shared so every corner notice looks the same.
 */
export function NoticeCard(props: NoticeCardProps) {
  onSettled(() => dockAboveComposer())
  const [dx, setDx] = createSignal(0)
  const [dragging, setDragging] = createSignal(false)
  const [leaving, setLeaving] = createSignal(0)
  let start: {
    x: number
    y: number
    t: number
    id: number
    dragging: boolean
  } | null = null

  const onPointerDown = (e: PointerEvent) => {
    if (!props.onSwipeDismiss || e.button !== 0) return
    start = {
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      id: e.pointerId,
      dragging: false,
    }
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return
    const x = e.clientX - start.x
    const y = e.clientY - start.y
    if (!start.dragging) {
      // A mostly vertical move belongs to Sonner's swipe-down or the page.
      if (Math.abs(y) > Math.abs(x) && Math.abs(y) > SWIPE_START) {
        start = null
        return
      }
      if (Math.abs(x) < SWIPE_START) return
      start.dragging = true
      setDragging(true)
      // Missing in some test DOMs; the swipe works without it.
      ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    }
    // Sonner's own handler would read this sideways move as a cancelled
    // swipe-down; the card owns it now.
    e.stopPropagation()
    setDx(x)
  }
  const onPointerUp = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return
    const elapsed = Math.max(1, performance.now() - start.t)
    const { x, dragging: wasDragging } = start
    start = null
    if (!wasDragging) return
    setDragging(false)
    const distance = e.clientX - x
    if (
      Math.abs(distance) >= SWIPE_DISMISS_DISTANCE ||
      Math.abs(distance) / elapsed > SWIPE_DISMISS_VELOCITY
    ) {
      setLeaving(Math.sign(distance) || 1)
      props.onSwipeDismiss?.()
      return
    }
    setDx(0)
  }

  return (
    <div
      role="status"
      data-testid={props.testId}
      data-swiping={dragging() ? "" : undefined}
      class={cn(
        "w-full rounded-lg border border-border bg-background shadow-md",
        props.onSwipeDismiss && "touch-pan-y select-none",
        !dragging() && "transition-[transform,opacity] duration-200",
        props.class
      )}
      style={{
        transform: leaving()
          ? `translateX(${leaving() * 120}%)`
          : dx()
            ? `translateX(${dx()}px)`
            : undefined,
        opacity: leaving()
          ? 0
          : dx()
            ? Math.max(0.3, 1 - Math.abs(dx()) / 240)
            : undefined,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        start = null
        setDragging(false)
        setDx(0)
      }}
    >
      <div class="flex items-center gap-2.5 py-1.5 pr-1.5 pl-3">
        <div class="flex shrink-0 text-base leading-none" aria-hidden="true">
          {props.icon}
        </div>
        <div class="line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug">
          {props.message}
        </div>
        <Show when={props.children}>
          <div class="flex shrink-0 items-center">{props.children}</div>
        </Show>
        <Show when={props.onClose}>
          {/* 32px to look at, 44px to hit: the ::after reaches past it. */}
          <button
            type="button"
            aria-label={props.closeLabel ?? "Dismiss"}
            class="relative flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground after:absolute after:-inset-1.5 after:content-['']"
            onClick={() => props.onClose?.()}
          >
            <X size={16} />
          </button>
        </Show>
      </div>
    </div>
  )
}
