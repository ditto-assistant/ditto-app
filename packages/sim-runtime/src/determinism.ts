/**
 * One call to make a simulator page deterministic: seeded `Math.random` and
 * `crypto.randomUUID`, and `Date`/`performance.now` on a controllable clock.
 * Call it before any app code runs.
 */

import { createClock, type SimClock } from "./clock"
import { createRng, installSeededRandom, type SimRng } from "./rng"

export interface DeterminismOptions {
  /** RNG seed. Omit to leave randomness alone. */
  seed?: string | number
  /** Frozen start time (ISO, epoch ms). Omit to leave the clock alone. */
  clock?: string | number
  /** Clock rate after start; default 1. Use 0 to stay frozen. */
  rate?: number
  target?: typeof globalThis
}

export interface Determinism {
  rng?: SimRng
  clock?: SimClock
  uninstall(): void
}

/** Read `?simSeed=` and `?simClock=` (and `?simClockRate=`) from a URL. */
export function determinismFromURL(
  search: string = globalThis.location?.search ?? ""
): DeterminismOptions {
  const params = new URLSearchParams(search)
  const options: DeterminismOptions = {}
  const seed = params.get("simSeed")
  if (seed) options.seed = seed
  const clock = params.get("simClock")
  if (clock) options.clock = /^\d+$/.test(clock) ? Number(clock) : clock
  const rate = params.get("simClockRate")
  // A blank value means "default", not `Number("") === 0` (frozen).
  if (rate !== null && rate.trim() !== "") {
    const parsed = Number(rate)
    if (Number.isFinite(parsed)) options.rate = parsed
  }
  return options
}

export function installDeterminism(options: DeterminismOptions): Determinism {
  const target = options.target ?? globalThis
  const undo: Array<() => void> = []
  let rng: SimRng | undefined
  let clock: SimClock | undefined
  const unwind = () => {
    for (const fn of undo.splice(0).reverse()) fn()
  }
  try {
    if (options.seed !== undefined) {
      rng = createRng(options.seed)
      undo.push(installSeededRandom(rng, target))
    }
    if (options.clock !== undefined) {
      clock = createClock({ start: options.clock, rate: options.rate ?? 1 })
      undo.push(clock.install(target))
    }
  } catch (error) {
    // A bad clock must not leave the seeded RNG patched with no way to undo it.
    unwind()
    throw error
  }
  return {
    rng,
    clock,
    uninstall: unwind,
  }
}
