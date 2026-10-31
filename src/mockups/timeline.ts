import { type Accessor, createSignal, onCleanup } from "solid-js"

/** One scripted moment in a mockup scenario, `at` ms after Play. */
export type TimelineStep = {
  at: number
  run: () => void
}

export type Timeline = {
  playing: Accessor<boolean>
  /** Elapsed scenario time in ms (scaled by speed). */
  elapsed: Accessor<number>
  duration: number
  speed: Accessor<number>
  setSpeed: (speed: number) => void
  play: () => void
  pause: () => void
  restart: () => void
  /** Reset, then apply every step up to `ms` without animating. */
  seek: (ms: number) => void
}

/**
 * Drive a scripted scenario (text deltas, tool calls starting/finishing,
 * approvals) into whatever store a mockup renders from.
 *
 * `reset` must put that store back to its pre-Play state; every step after
 * it is applied in `at` order. Call inside a component: the clock stops on
 * cleanup.
 */
export function createTimeline(options: {
  steps: TimelineStep[]
  reset: () => void
  /** Extra time after the last step before the scenario counts as done. */
  tail?: number
}): Timeline {
  const steps = [...options.steps].sort((a, b) => a.at - b.at)
  const duration = (steps.at(-1)?.at ?? 0) + (options.tail ?? 600)
  const [playing, setPlaying] = createSignal(false)
  const [elapsed, setElapsed] = createSignal(0)
  const [speed, setSpeed] = createSignal(1)
  let next = 0
  // A timer, not requestAnimationFrame: rAF stops in background tabs and
  // headless panes, which froze playback during QA.
  let frame: ReturnType<typeof setTimeout> | undefined
  let last = 0

  // Every play() starts a new run and every stop() ends it. A tick, or a
  // step loop, that finds its run gone stops at once, so a step that pauses,
  // restarts or seeks can never leave a second timer chain behind.
  let run = 0

  const applyUntil = (ms: number, owner = run) => {
    while (owner === run && next < steps.length && steps[next].at <= ms) {
      // Advance first: the step may reset the cursor (restart, seek).
      steps[next++].run()
    }
  }

  const tick = (owner: number) => {
    if (owner !== run) return
    const now = performance.now()
    const ms = elapsed() + (now - last) * speed()
    last = now
    setElapsed(Math.min(ms, duration))
    try {
      applyUntil(ms, owner)
    } catch (error) {
      // Restore the pre-Play store and cursor before surfacing the failure,
      // so Play never resumes from a half-applied step.
      reset()
      throw error
    }
    if (owner !== run) return
    if (ms >= duration) {
      stop()
      return
    }
    frame = setTimeout(() => tick(owner), 16)
  }

  const stop = () => {
    run++
    clearTimeout(frame)
    setPlaying(false)
  }

  const reset = () => {
    stop()
    next = 0
    setElapsed(0)
    options.reset()
  }

  const play = () => {
    if (playing()) return
    if (elapsed() >= duration) reset()
    const owner = ++run
    setPlaying(true)
    last = performance.now()
    frame = setTimeout(() => tick(owner), 16)
  }

  onCleanup(stop)

  return {
    playing,
    elapsed,
    duration,
    speed,
    setSpeed,
    play,
    pause: stop,
    restart: () => {
      reset()
      play()
    },
    seek: (ms: number) => {
      reset()
      const target = Math.max(0, Math.min(ms, duration))
      applyUntil(target)
      setElapsed(target)
    },
  }
}

/** Build steps that stream `text` into `append` a few characters at a time. */
export function streamText(
  start: number,
  text: string,
  append: (chunk: string) => void,
  options: { chunk?: number; every?: number } = {}
): TimelineStep[] {
  const size = options.chunk ?? 4
  const every = options.every ?? 28
  const out: TimelineStep[] = []
  for (let i = 0; i < text.length; i += size) {
    const chunk = text.slice(i, i + size)
    out.push({ at: start + (i / size) * every, run: () => append(chunk) })
  }
  return out
}

/** When a `streamText` run that starts at `start` finishes. */
export function streamEnd(
  start: number,
  text: string,
  options: { chunk?: number; every?: number } = {}
): number {
  const size = options.chunk ?? 4
  const every = options.every ?? 28
  return start + Math.ceil(text.length / size) * every
}
