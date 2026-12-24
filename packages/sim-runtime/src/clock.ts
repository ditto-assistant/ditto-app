/**
 * A controllable clock for `Date` and `performance.now`.
 *
 * Virtual time runs at `rate` × real time from wherever it was last `set`,
 * plus any explicit `advance`. Wall time (`Date`) and monotonic time
 * (`performance.now`) share the elapsed part, but only wall time jumps on
 * `set`, so `performance.now` never runs backwards.
 *
 * Timers (`setTimeout`, `requestAnimationFrame`) keep real time: a recorder
 * that needs a timer to fire waits for it, and `advance` only moves what the
 * page reads as "now".
 */

export interface SimClock {
  /** Current virtual wall time as an ISO-8601 string. */
  now(): string
  /** Current virtual wall time in epoch milliseconds. */
  ms(): number
  /** Virtual monotonic time, as `performance.now()` reports it. */
  perfNow(): number
  /** Jump wall time to an ISO string, epoch ms or Date. */
  set(time: string | number | Date): void
  /** Move time forward by `ms` (wall and monotonic). Negative is rejected. */
  advance(ms: number): void
  /** Run at `x` × real time from now on. `0` freezes the clock. */
  rate(x: number): void
  /** The current rate. */
  currentRate(): number
  /**
   * Patch `Date` and `performance.now` on `target` to read this clock.
   * Idempotent; returns a function that restores the originals.
   */
  install(target?: ClockTarget): () => void
  /** Whether `install` has patched a target. */
  installed(): boolean
}

export interface SimClockOptions {
  /** Starting wall time. Defaults to the real current time. */
  start?: string | number | Date
  /** Starting rate. Defaults to 1 (real time); 0 starts frozen. */
  rate?: number
  /** Real monotonic source. Defaults to the unpatched `performance.now`. */
  realNow?: () => number
}

export type ClockTarget = {
  Date: DateConstructor
  performance?: { now(): number }
}

function toEpochMs(time: string | number | Date): number {
  const ms =
    typeof time === "number"
      ? time
      : time instanceof Date
        ? time.getTime()
        : Date.parse(time)
  if (!Number.isFinite(ms))
    throw new RangeError(`[sim-runtime] invalid clock time: ${String(time)}`)
  return ms
}

const RealDate = Date

/**
 * One clock's patch on a target. Clocks can be installed over each other;
 * `original*` is what was there before this layer, and is handed to the
 * layer above when this one is removed out of order.
 */
type ClockLayer = {
  OriginalDate: DateConstructor
  originalPerfNow: (() => number) | undefined
}

const clockLayers = new WeakMap<object, ClockLayer[]>()
const realPerformanceNow =
  typeof performance !== "undefined"
    ? performance.now.bind(performance)
    : () => RealDate.now()

export function createClock(options: SimClockOptions = {}): SimClock {
  const realNow = options.realNow ?? realPerformanceNow
  let rate = options.rate ?? 1
  if (!Number.isFinite(rate) || rate < 0)
    throw new RangeError(`[sim-runtime] invalid clock rate: ${rate}`)
  let realAnchor = realNow()
  let elapsedAnchor = 0
  const perfBase = realAnchor
  let wallOffset = toEpochMs(options.start ?? RealDate.now())
  let restore: (() => void) | undefined

  const elapsed = () => elapsedAnchor + (realNow() - realAnchor) * rate

  const clock: SimClock = {
    ms: () => wallOffset + elapsed(),
    now: () => new RealDate(clock.ms()).toISOString(),
    perfNow: () => perfBase + elapsed(),
    set(time) {
      wallOffset = toEpochMs(time) - elapsed()
    },
    advance(ms) {
      if (!Number.isFinite(ms) || ms < 0)
        throw new RangeError(`[sim-runtime] advance() needs ms >= 0, got ${ms}`)
      elapsedAnchor += ms
    },
    rate(x) {
      if (!Number.isFinite(x) || x < 0)
        throw new RangeError(`[sim-runtime] invalid clock rate: ${x}`)
      elapsedAnchor = elapsed()
      realAnchor = realNow()
      rate = x
    },
    currentRate: () => rate,
    installed: () => restore !== undefined,
    install(target = globalThis as unknown as ClockTarget) {
      if (restore) return restore
      const perf = target.performance
      const layer: ClockLayer = {
        OriginalDate: target.Date,
        originalPerfNow: perf?.now,
      }
      let layers = clockLayers.get(target)
      if (!layers) clockLayers.set(target, (layers = []))
      layers.push(layer)

      // Read `layer.OriginalDate` at call time: it changes if a clock below
      // this one is restored first.
      const SimDate = function (this: unknown, ...args: unknown[]) {
        const OriginalDate = layer.OriginalDate
        if (!new.target) return new OriginalDate(clock.ms()).toString()
        return args.length === 0
          ? new OriginalDate(clock.ms())
          : new (OriginalDate as unknown as new (...a: unknown[]) => Date)(
              ...args
            )
      } as unknown as DateConstructor
      Object.defineProperties(SimDate, {
        prototype: { value: layer.OriginalDate.prototype },
        now: { value: () => clock.ms(), writable: true, configurable: true },
        parse: {
          value: layer.OriginalDate.parse,
          writable: true,
          configurable: true,
        },
        UTC: {
          value: layer.OriginalDate.UTC,
          writable: true,
          configurable: true,
        },
      })
      const dropLayer = () => {
        const stack = clockLayers.get(target) ?? []
        const index = stack.indexOf(layer)
        if (index >= 0) stack.splice(index, 1)
        if (stack.length === 0) clockLayers.delete(target)
      }
      target.Date = SimDate
      try {
        if (perf)
          Object.defineProperty(perf, "now", {
            configurable: true,
            writable: true,
            value: () => clock.perfNow(),
          })
      } catch (error) {
        // `performance.now` cannot be patched (e.g. non-configurable): undo
        // the Date patch so a failed install leaves the target untouched.
        target.Date = layer.OriginalDate
        dropLayer()
        throw error
      }

      // Bookkeeping (the layer stack and `restore`) is only dropped once the
      // patch is fully unwound, so a restore that throws part-way (say, the
      // target was frozen after install) still reports `installed()` and can
      // be retried.
      restore = () => {
        const stack = clockLayers.get(target) ?? []
        const index = stack.indexOf(layer)
        if (index < 0) {
          restore = undefined
          return
        }
        if (index < stack.length - 1) {
          // Removed out of order: a later clock is still installed on top.
          // Leave its patch in place, but have it restore what this layer
          // found, not this layer's patch.
          const above = stack[index + 1]
          above.OriginalDate = layer.OriginalDate
          above.originalPerfNow = layer.originalPerfNow
          dropLayer()
          restore = undefined
          return
        }
        target.Date = layer.OriginalDate
        const originalPerfNow = layer.originalPerfNow
        if (perf && originalPerfNow && perf.now !== originalPerfNow) {
          // Drop the own property so the prototype's now() shows through.
          delete (perf as { now?: unknown }).now
          if (perf.now !== originalPerfNow)
            Object.defineProperty(perf, "now", {
              configurable: true,
              writable: true,
              value: originalPerfNow,
            })
        }
        dropLayer()
        restore = undefined
      }
      return restore
    },
  }
  return clock
}
