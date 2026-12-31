import { AlarmClock, X } from "lucide-solid"
import { createSignal, onCleanup, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { msg, useT } from "@/i18n"
import { triggerGestureHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"

/** How far a finger moves before this is a swipe and not a tap or a scroll. */
const SLOP = 10
/** The system's own back gesture starts this close to either edge. */
const EDGE = 24
const SETTLE_MS = 180

/** How far to pull a row before letting go does something. */
const reach = (width: number) => Math.min(112, width * 0.35)

/**
 * A row to put away with a finger: left dismisses it, right offers to snooze
 * it. Vertical movement stays with the feed. A swipe is a shortcut only, so
 * whatever it does also has a button.
 */
export function AwaySwipe(props: {
  enabled: boolean
  /** Resolves once the row is gone, or has to come back. */
  onDismiss: () => Promise<void>
  onSnooze: () => void
  children: JSX.Element
}) {
  const t = useT()
  const [offset, setOffset] = createSignal(0)
  const [moving, setMoving] = createSignal(false)
  const [armed, setArmed] = createSignal(false)
  // From the first pull until the row is back at rest.
  const [loose, setLoose] = createSignal(false)
  let row!: HTMLDivElement
  let touch:
    | { id: number; x: number; y: number; width: number; armed: boolean }
    | undefined
  let dragging = false
  let swallowClick = false
  let gone = false
  let resting: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    gone = true
    clearTimeout(resting)
  })
  function rest() {
    if (gone) return
    setOffset(0)
    resting = setTimeout(() => setLoose(false), SETTLE_MS)
  }

  function begin(event: PointerEvent) {
    swallowClick = false
    if (touch || !props.enabled || offset() !== 0) return
    if (event.pointerType === "mouse" || !event.isPrimary) return
    if (event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return
    touch = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: row.clientWidth,
      armed: false,
    }
  }
  function move(event: PointerEvent) {
    if (!touch || event.pointerId !== touch.id) return
    const dx = event.clientX - touch.x
    if (!dragging) {
      const dy = Math.abs(event.clientY - touch.y)
      if (Math.max(Math.abs(dx), dy) < SLOP) return
      if (dy >= Math.abs(dx)) {
        touch = undefined
        return
      }
      dragging = true
      setArmed(false)
      row.setPointerCapture?.(event.pointerId)
      clearTimeout(resting)
      setLoose(true)
      setMoving(true)
    }
    const past = Math.abs(dx) >= reach(touch.width)
    if (past !== touch.armed) {
      touch.armed = past
      setArmed(past)
      if (past) triggerGestureHaptic("selection")
    }
    setOffset(dx)
  }
  async function end(event: PointerEvent) {
    if (!touch || event.pointerId !== touch.id) return
    // Where the finger lifts decides, and not the last move that was reported.
    const dx = event.clientX - touch.x
    const width = touch.width
    const act = Math.abs(dx) >= reach(width)
    const left = dx < 0
    touch = undefined
    if (!dragging) return
    dragging = false
    // The finger that swiped lifts as a click on whatever is under it.
    swallowClick = true
    setTimeout(() => (swallowClick = false), 300)
    setMoving(false)
    if (!act || !left || event.type === "pointercancel") {
      rest()
      if (act && event.type !== "pointercancel") props.onSnooze()
      return
    }
    setOffset(-width)
    await Promise.all([
      props.onDismiss(),
      new Promise((done) => setTimeout(done, SETTLE_MS)),
    ])
    rest()
  }

  const side = () => (offset() < 0 ? "left" : "right")
  return (
    <div
      ref={(element) => {
        row = element
        element.addEventListener(
          "click",
          (event) => {
            if (!swallowClick) return
            swallowClick = false
            event.preventDefault()
            event.stopPropagation()
          },
          true
        )
      }}
      data-away-swipe
      class={cn(
        "relative",
        props.enabled && "touch-pan-y",
        // Only then, so focus rings are not cut off otherwise.
        loose() && "overflow-x-clip select-none"
      )}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={(event) => void end(event)}
      onPointerCancel={(event) => void end(event)}
    >
      <Show when={offset() !== 0}>
        <div
          aria-hidden="true"
          data-away-swipe-action={side() === "left" ? "dismiss" : "snooze"}
          class={cn(
            "absolute inset-y-0 flex items-center overflow-hidden rounded-lg text-sm font-semibold whitespace-nowrap",
            side() === "left" ? "right-0 justify-end" : "left-0",
            !armed()
              ? "bg-muted text-muted-foreground"
              : side() === "left"
                ? "bg-foreground text-background"
                : "bg-primary text-primary-foreground"
          )}
          style={{ width: `${Math.abs(offset())}px` }}
        >
          <span class="inline-flex items-center gap-1.5 px-3">
            <Show
              when={side() === "left"}
              fallback={
                <>
                  <AlarmClock class="size-[18px]" />
                  {t(msg("Snooze"))}
                </>
              }
            >
              {t(msg("Dismiss"))}
              <X class="size-[18px]" />
            </Show>
          </span>
        </div>
      </Show>
      <div
        class={cn(
          !moving() && "transition-transform duration-150 ease-out",
          "motion-reduce:transition-none"
        )}
        style={
          offset() !== 0
            ? { transform: `translateX(${offset()}px)` }
            : undefined
        }
      >
        {props.children}
      </div>
    </div>
  )
}
