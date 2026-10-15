import { createSignal, type JSX, Show } from "solid-js"
import { cn } from "@/lib/utils"

/** How far, in px, a card must travel sideways before letting go dismisses it. */
const SWIPE_DISMISS_DISTANCE = 80
/** A quick flick dismisses even when it travelled less (px per ms). */
const SWIPE_DISMISS_VELOCITY = 0.5
/** Movement below this is a tap, so the buttons inside still click. */
const SWIPE_START = 8

type NoticeCardProps = {
  icon: JSX.Element
  message: JSX.Element
  /** The card's buttons, primary first. */
  children: JSX.Element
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
 * The corner card the app update prompt uses: icon, one line of text, then
 * its buttons. Shared so every corner notice looks the same.
 */
export function NoticeCard(props: NoticeCardProps) {
  const [dx, setDx] = createSignal(0)
  const [dragging, setDragging] = createSignal(false)
  const [leaving, setLeaving] = createSignal(0)
  let start: { x: number; y: number; t: number; id: number } | null = null

  const onPointerDown = (e: PointerEvent) => {
    if (!props.onSwipeDismiss || e.button !== 0) return
    start = {
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      id: e.pointerId,
    }
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return
    const x = e.clientX - start.x
    const y = e.clientY - start.y
    if (!dragging()) {
      // A mostly vertical move belongs to Sonner's swipe-down or the page.
      if (Math.abs(y) > Math.abs(x) && Math.abs(y) > SWIPE_START) {
        start = null
        return
      }
      if (Math.abs(x) < SWIPE_START) return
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
    start = null
    if (!dragging()) return
    setDragging(false)
    const distance = dx()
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
        "max-w-md rounded-lg border border-border bg-background shadow-lg",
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
      {/* One row while it fits. When it does not (a phone), the buttons wrap
          to a row of their own, each half the width, rather than squeezing
          the message into a column a word wide. */}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
        <div class="text-xl" aria-hidden="true">
          {props.icon}
        </div>
        <div class="min-w-48 flex-1 text-sm">{props.message}</div>
        <Show when={props.children}>
          <div class="flex grow items-center gap-2 sm:grow-0 max-sm:*:flex-1">
            {props.children}
          </div>
        </Show>
      </div>
    </div>
  )
}
