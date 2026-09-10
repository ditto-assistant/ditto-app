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

interface OverrideEntry {
  matcher: SimulatorOverrideMatcher
  override: SimulatorOverride
  /** Remaining matches before auto-expiry; `Infinity` for sticky overrides. */
  remaining: number
}

const PERSISTED_OVERRIDES_KEY = "ditto-simulator-endpoint-overrides"

// Most-recently-set entries are unshifted to the front, so a later override
// wins over an earlier overlapping one.
const overrides: OverrideEntry[] = []
let hydratedPersistedOverrides = false

const matcherKey = (matcher: SimulatorOverrideMatcher): string =>
  matcher instanceof RegExp
    ? `re:${matcher.source}:${matcher.flags}`
    : `str:${matcher}`

const entryMatches = (
  entry: OverrideEntry,
  path: string,
  method: string
): boolean => {
  const wantMethod = entry.override.method
  if (wantMethod && wantMethod.toUpperCase() !== method.toUpperCase()) {
    return false
  }
  return entry.matcher instanceof RegExp
    ? entry.matcher.test(path)
    : path.includes(entry.matcher)
}

/**
 * Register (or replace) an override. An existing override with the same matcher
 * is replaced rather than stacked, so repeated calls are idempotent.
 */
export function setSimulatorOverride(
  matcher: SimulatorOverrideMatcher,
  override: SimulatorOverride
): void {
  clearSimulatorOverride(matcher)
  overrides.unshift({
    matcher,
    override,
    remaining: override.times ?? Number.POSITIVE_INFINITY,
  })
}

/** Remove a specific override (matched by its matcher's identity). */
export function clearSimulatorOverride(
  matcher: SimulatorOverrideMatcher
): void {
  const key = matcherKey(matcher)
  for (let i = overrides.length - 1; i >= 0; i--) {
    if (matcherKey(overrides[i].matcher) === key) overrides.splice(i, 1)
  }
}

/** Remove every active override (reset to the pure success scenario). */
export function clearSimulatorOverrides(): void {
  overrides.length = 0
}

/** Snapshot of active overrides — handy for asserting state from a test. */
export function listSimulatorOverrides(): Array<{
  matcher: string
  override: SimulatorOverride
  remaining: number
}> {
  return overrides.map((e) => ({
    matcher: matcherKey(e.matcher),
    override: e.override,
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

  for (let i = 0; i < overrides.length; i++) {
    const entry = overrides[i]
    if (!entryMatches(entry, path, method)) continue
    if (entry.remaining !== Number.POSITIVE_INFINITY) {
      entry.remaining -= 1
      if (entry.remaining <= 0) overrides.splice(i, 1)
    }
    return entry.override
  }
  return null
}
