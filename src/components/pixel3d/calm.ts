/**
 * Whether Pixels hold still.
 *
 * The app being quick matters more than Pixel moving. So everyone stops when
 * the person asks for less motion, on devices with little memory, and for a
 * while whenever the device can't keep up. `data-pixels="still"` on the page
 * tells the style sheets the same.
 */
const media =
  typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : undefined

/** Gigabytes. Only some browsers say. */
const LITTLE_MEMORY = 2
/** Drawing counts as late from this share of rounds, for this many seconds. */
const LATE = 0.4
const LATE_FOR = 3
/** Seconds to hold still before trying again. Doubles each time, up to a limit. */
const REST = 60
const LONGEST_REST = 960
/** Seconds the processor has to be free again before Pixels move. */
const FREE_FOR = 30

type PressureObserverLike = new (
  callback: (records: { state: string }[]) => void
) => {
  observe: (source: "cpu", options: { sampleInterval: number }) => Promise<void>
}

const listeners = new Set<() => void>()
let weak = false
let pressed = false
let tired = false
let freed: ReturnType<typeof setTimeout> | undefined
let lateSince: number | undefined
let rest = REST
let was = false

const strained = () => weak || pressed || tired
export const isCalm = () => !!media?.matches || strained()

/** Calls back whenever `isCalm` changes. Returns a way to stop. */
export function onCalm(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function update() {
  if (strained()) document.documentElement.dataset.pixels = "still"
  else delete document.documentElement.dataset.pixels
  if (was === isCalm()) return
  was = isCalm()
  for (const listener of listeners) listener()
}

/** Tells how often drawing comes late, from 0 to 1. `now` is in seconds. */
export function noteLate(share: number, now: number) {
  if (share < LATE || tired) {
    lateSince = undefined
    return
  }
  lateSince ??= now
  if (now - lateSince < LATE_FOR) return
  lateSince = undefined
  tired = true
  setTimeout(() => {
    tired = false
    update()
  }, rest * 1000)
  rest = Math.min(LONGEST_REST, rest * 2)
  update()
}

/** The processor's own report, in browsers that pass it on. */
function onPressure(state: string) {
  const busy = state === "serious" || state === "critical"
  if (busy) {
    clearTimeout(freed)
    freed = undefined
    pressed = true
    update()
  } else if (pressed)
    freed ??= setTimeout(() => {
      freed = undefined
      pressed = false
      update()
    }, FREE_FOR * 1000)
}

/** Starts watching the device. Call once. */
export function watchDevice() {
  was = isCalm()
  media?.addEventListener?.("change", update)
  const { deviceMemory } = navigator as { deviceMemory?: number }
  weak = deviceMemory !== undefined && deviceMemory <= LITTLE_MEMORY
  const { PressureObserver } = globalThis as {
    PressureObserver?: PressureObserverLike
  }
  if (PressureObserver)
    try {
      new PressureObserver((records) => {
        const last = records.at(-1)
        if (last) onPressure(last.state)
      })
        .observe("cpu", { sampleInterval: 2000 })
        // Not every device can tell.
        .catch(() => {})
    } catch {
      // Embedded pages may not be allowed to ask.
    }
  update()
}
