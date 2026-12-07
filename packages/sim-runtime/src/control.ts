/**
 * `window.__dittoSim`: the one interface recorders and agents drive a
 * simulator through (control API version 1).
 */

import { createClock, type SimClock } from "./clock"
import { createEventBus, type SimEventBus } from "./events"
import type { SimFlagStore } from "./flags"
import {
  setSimulatorLatencyMs,
  simulatorInFlightRequests,
  simulatorLatencyMs,
} from "./latency"
import type {
  SimOverrideInput,
  SimOverrideMatcher,
  SimOverrideRegistry,
} from "./overrides"

export interface DittoSimClock {
  /** Virtual wall time, ISO-8601. */
  now(): string
  /** Jump wall time (ISO string or epoch ms). */
  set(iso: string | number): void
  advance(ms: number): void
  /** `x` × real time; `0` freezes. */
  rate(x: number): void
}

export interface DittoSim {
  version: 1
  /** Reload into a named world. */
  scenario(name: string): Promise<void>
  /** Turn flags on/off (only flags from the app's registry). */
  setFlags(flags: Record<string, boolean>): void | Promise<void>
  /** Force a response for requests whose path matches. */
  override(matcher: SimOverrideMatcher, override: SimOverrideInput): void
  clearOverrides(): void
  clock: DittoSimClock
  /** Simulated round trip for every routed request. */
  latency(ms: number): void
  /** Push a server event (SSE / WebSocket) into the app. */
  emit(event: string, payload?: unknown): void
  /** Serializable world state, for assertions. */
  state(): unknown
  /** Resolves once no simulated request is in flight. */
  ready(): Promise<void>
}

declare global {
  interface Window {
    __dittoSim?: DittoSim
  }
}

export interface InstallSimControlOptions<X extends object = object> {
  /** Window (or any object) to install on. Defaults to `window`. */
  target?: object
  /** Extra global names that point at the same object (e.g. legacy aliases). */
  aliases?: readonly string[]
  /**
   * App-specific methods merged onto the same object. Standard members win
   * on a name clash, except where an option below supplies the
   * implementation.
   */
  extensions?: X
  flags?: SimFlagStore
  /** Custom `setFlags` (e.g. set the store, then refetch the app's flags). */
  setFlags?: (flags: Record<string, boolean>) => void | Promise<void>
  overrides?: SimOverrideRegistry
  /**
   * The clock behind `clock`. It is installed over `Date` and
   * `performance.now` on the first `set`/`advance`/`rate` call unless
   * `installClock` is `"eager"` (now) or `false` (never).
   */
  clock?: SimClock
  installClock?: "lazy" | "eager" | false
  events?: SimEventBus
  /** Custom `emit`. Defaults to publishing on `events`. */
  emit?: (event: string, payload?: unknown) => void
  /** Custom `scenario`. Defaults to reloading with `?<scenarioParam>=name`. */
  scenario?: (name: string) => Promise<void>
  /** Query parameter the default `scenario` sets. Default `"scenario"`. */
  scenarioParam?: string
  /** Custom `latency`. Defaults to the shared `?simLatency=` setting. */
  latency?: (ms: number) => void
  /** Extra state merged into `state()`. */
  state?: () => Record<string, unknown>
  /**
   * Custom `ready`. Defaults to: no simulated request in flight for two
   * consecutive checks (`timeoutMs`, default 10 s, then it rejects).
   */
  ready?: () => Promise<void>
  readyTimeoutMs?: number
}

export interface SimControlHandle<X extends object = object> {
  api: DittoSim & X
  clock: SimClock
  events: SimEventBus
  /** Remove the globals and restore any patched clock. */
  uninstall(): void
}

/** Wait until nothing simulated is in flight (two quiet checks in a row). */
export async function waitForSimulatorIdle(
  timeoutMs = 10_000,
  inFlight: () => number = () => simulatorInFlightRequests().length
): Promise<void> {
  // The deadline is one real timer, not `Date.now()` (the simulated clock
  // may be frozen or jumped) and not a count of poll ticks (a throttled
  // background tab can stretch every 16 ms poll to a second or more).
  let timedOut = false
  let deadline: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => {
      timedOut = true
      reject(
        new Error(
          `[sim-runtime] ready() timed out after ${timeoutMs} ms with ${inFlight()} request(s) in flight`
        )
      )
    }, timeoutMs)
  })
  const poll = async () => {
    let quiet = 0
    while (quiet < 2 && !timedOut) {
      await new Promise((resolve) => setTimeout(resolve, 16))
      quiet = inFlight() === 0 ? quiet + 1 : 0
    }
  }
  try {
    await Promise.race([poll(), timeout])
  } finally {
    clearTimeout(deadline)
  }
}

export function installSimControl<X extends object = object>(
  options: InstallSimControlOptions<X> = {}
): SimControlHandle<X> {
  const target = (options.target ??
    (typeof window === "undefined" ? globalThis : window)) as Record<
    string,
    unknown
  >
  const clock = options.clock ?? createClock()
  const events = options.events ?? createEventBus()
  const mode = options.installClock ?? "lazy"
  let restoreClock: (() => void) | undefined
  const ensureClock = () => {
    if (mode !== false && !clock.installed()) restoreClock = clock.install()
  }
  if (mode === "eager") ensureClock()

  const scenarioParam = options.scenarioParam ?? "scenario"
  let currentScenario: string | null = null
  try {
    currentScenario = new URLSearchParams(
      globalThis.location?.search ?? ""
    ).get(scenarioParam)
  } catch {
    // No location.
  }

  const standard: DittoSim = {
    version: 1,
    scenario:
      options.scenario ??
      (async (name) => {
        const url = new URL(globalThis.location.href)
        url.searchParams.set(scenarioParam, name)
        globalThis.location.assign(url.href)
        // The page is going away; never resolve into a world being torn down.
        await new Promise(() => {})
      }),
    setFlags: (flags) => {
      if (options.setFlags) return options.setFlags(flags)
      if (!options.flags)
        throw new Error("[sim-runtime] setFlags needs a flag store")
      options.flags.set(flags)
    },
    override: (matcher, override) => {
      if (!options.overrides)
        throw new Error("[sim-runtime] override needs an override registry")
      options.overrides.set(matcher, override)
    },
    clearOverrides: () => options.overrides?.clearAll(),
    clock: {
      now: () => clock.now(),
      set: (time) => {
        ensureClock()
        clock.set(time)
      },
      advance: (ms) => {
        ensureClock()
        clock.advance(ms)
      },
      rate: (x) => {
        ensureClock()
        clock.rate(x)
      },
    },
    latency: options.latency ?? ((ms) => setSimulatorLatencyMs(ms)),
    emit: options.emit ?? ((event, payload) => events.emit(event, payload)),
    state: () => ({
      version: 1,
      scenario: currentScenario,
      clock: { now: clock.now(), rate: clock.currentRate() },
      latencyMs: simulatorLatencyMs(),
      flags: options.flags?.overrides() ?? {},
      // Effective flags (registry keys with their state; unlisted flags are
      // on). The video recorder captures this per scene for the flag audit.
      flagsEffective: options.flags?.effective() ?? {},
      flagsDefault: true,
      overrides: options.overrides?.list() ?? [],
      inFlight: simulatorInFlightRequests().length,
      ...(options.state?.() ?? {}),
    }),
    ready:
      options.ready ?? (() => waitForSimulatorIdle(options.readyTimeoutMs)),
  }

  const api = Object.assign(
    {},
    options.extensions ?? {},
    standard
  ) as DittoSim & X
  const names = ["__dittoSim", ...(options.aliases ?? [])]
  for (const name of names) target[name] = api

  return {
    api,
    clock,
    events,
    uninstall() {
      for (const name of names) if (target[name] === api) delete target[name]
      restoreClock?.()
      restoreClock = undefined
    },
  }
}
