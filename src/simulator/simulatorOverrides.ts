/**
 * Injectable endpoint overrides for the simulator.
 *
 * The simulator is a scenario runner: by default every handled endpoint returns
 * its success-scenario payload. Overrides let a test force any endpoint to
 * return a custom status/body — the *failure* scenarios — giving total control
 * over what the simulated backend returns. This makes error and loading states
 * that are unreachable against a real backend integration-testable.
 *
 * Overrides are checked first in `handleSimulatorRequest`, before any route
 * matching, so they can force a response even for endpoints that would
 * otherwise fall through to the network.
 */

import { FaultLayer, Rng, type Override } from "@omniaura/scenario-sim"

export interface SimulatorOverride {
  /**
   * HTTP status to return. `>= 400` surfaces to the app as a `DittoHTTPError`
   * (so `query.isError` fires); `204` resolves with no body.
   */
  status: number
  /**
   * Response body. For `>= 400` it becomes the error payload; for `2xx` it must
   * satisfy the endpoint's Zod schema. Omit for `204`.
   */
  body?: unknown
  /** Restrict to a single HTTP method (e.g. `"GET"`). Omit to match any method. */
  method?: string
  /**
   * Auto-expire the override after N matches — e.g. `times: 1` fails the next
   * request once, then the endpoint recovers to its normal behavior. Useful for
   * exercising transient-failure / retry paths. Omit for a sticky override.
   */
  times?: number
  /**
   * Hold the simulated response pending before resolving it. Useful for making
   * Solid Query pending/layout states deterministic in stability tests.
   */
  delayMs?: number
}

/** A path matcher: a substring (matched with `path.includes`) or a `RegExp`. */
export type SimulatorOverrideMatcher = string | RegExp

const PERSISTED_OVERRIDES_KEY = "ditto-simulator-endpoint-overrides"

// Most-recently-set entries are unshifted to the front, so a later override
// wins over an earlier overlapping one.
const faults = new FaultLayer(new Rng("ditto-endpoint-overrides"))
let hydratedPersistedOverrides = false

const matcherKey = (matcher: SimulatorOverrideMatcher): string =>
  matcher instanceof RegExp
    ? `re:${matcher.source}:${matcher.flags}`
    : `str:${matcher}`

const legacyOverride = (entry: Override): SimulatorOverride => ({
  status: entry.status ?? 500,
  ...(entry.body === undefined ? {} : { body: entry.body }),
  ...(entry.method === undefined ? {} : { method: entry.method }),
  ...(entry.times === undefined ? {} : { times: entry.times }),
  ...(entry.delayMs === undefined ? {} : { delayMs: entry.delayMs }),
})

const sharedMatcher = (matcher: SimulatorOverrideMatcher) =>
  matcher instanceof RegExp
    ? { regex: matcher.source, flags: matcher.flags }
    : matcher

const sharedMatcherKey = (matcher: Override["matcher"]) =>
  typeof matcher === "string"
    ? matcherKey(matcher)
    : matcherKey(new RegExp(matcher.regex, matcher.flags))

/**
 * Register (or replace) an override. An existing override with the same matcher
 * is replaced rather than stacked, so repeated calls are idempotent.
 */
export function setSimulatorOverride(
  matcher: SimulatorOverrideMatcher,
  override: SimulatorOverride
): void {
  clearSimulatorOverride(matcher)
  faults.setOverride({ matcher: sharedMatcher(matcher), ...override })
}

/** Remove a specific override (matched by its matcher's identity). */
export function clearSimulatorOverride(
  matcher: SimulatorOverrideMatcher
): void {
  const key = matcherKey(matcher)
  for (const entry of faults.listOverrides())
    if (sharedMatcherKey(entry.matcher) === key) faults.clearOverride(entry.id)
}

/** Remove every active override (reset to the pure success scenario). */
export function clearSimulatorOverrides(): void {
  faults.clearOverrides()
}

/** Snapshot of active overrides — handy for asserting state from a test. */
export function listSimulatorOverrides(): Array<{
  matcher: string
  override: SimulatorOverride
  remaining: number
}> {
  return faults.listOverrides().map((e) => ({
    matcher: sharedMatcherKey(e.matcher),
    override: legacyOverride(e),
    remaining: e.remaining,
  }))
}

function hydratePersistedOverrides(): void {
  if (hydratedPersistedOverrides) return
  hydratedPersistedOverrides = true

  if (typeof window === "undefined") return

  try {
    const raw = window.localStorage.getItem(PERSISTED_OVERRIDES_KEY)
    if (!raw) return

    const persisted = JSON.parse(raw) as Array<{
      matcher?: string
      override?: SimulatorOverride
    }>
    if (!Array.isArray(persisted)) return

    for (const entry of persisted.reverse()) {
      if (!entry?.matcher || !entry.override) continue
      setSimulatorOverride(entry.matcher, entry.override)
    }
  } catch (error) {
    console.warn(
      "[simulator] Ignoring invalid persisted endpoint overrides",
      error
    )
  }
}

/**
 * Returns the override that should handle this request, or `null` if none
 * matches. Decrements and expires `times`-limited overrides as a side effect,
 * so call this exactly once per request.
 */
export function matchSimulatorOverride(
  path: string,
  method: string
): SimulatorOverride | null {
  hydratePersistedOverrides()

  const entry = faults.matchOverride(path, method)
  return entry ? legacyOverride(entry) : null
}
