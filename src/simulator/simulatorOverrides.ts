/**
 * Injectable endpoint overrides for the simulator, backed by the shared
 * `@heyditto/sim-runtime` registry.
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

import {
  createOverrideRegistry,
  type SimOverride,
  type SimOverrideMatcher,
} from "@heyditto/sim-runtime/overrides"

/**
 * `status >= 400` surfaces to the app as a `DittoHTTPError` (so
 * `query.isError` fires); `204` resolves with no body. A `2xx` body must
 * satisfy the endpoint's Zod schema.
 */
export type SimulatorOverride = SimOverride

/** A path matcher: a substring (matched with `path.includes`) or a `RegExp`. */
export type SimulatorOverrideMatcher = SimOverrideMatcher

/** The registry `window.__dittoSim.override()` and every mock share. */
export const simulatorOverrides = createOverrideRegistry({
  persistKey: "ditto-simulator-endpoint-overrides",
})

/**
 * Register (or replace) an override. An existing override with the same matcher
 * is replaced rather than stacked, so repeated calls are idempotent.
 */
export function setSimulatorOverride(
  matcher: SimulatorOverrideMatcher,
  override: SimulatorOverride
): void {
  simulatorOverrides.set(matcher, override)
}

/** Remove a specific override (matched by its matcher's identity). */
export function clearSimulatorOverride(
  matcher: SimulatorOverrideMatcher
): void {
  simulatorOverrides.clear(matcher)
}

/** Remove every active override (reset to the pure success scenario). */
export function clearSimulatorOverrides(): void {
  simulatorOverrides.clearAll()
}

/** Snapshot of active overrides — handy for asserting state from a test. */
export function listSimulatorOverrides(): Array<{
  matcher: string
  override: SimulatorOverride
  remaining: number
}> {
  return simulatorOverrides.list()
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
  return simulatorOverrides.match(path, method)
}
