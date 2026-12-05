/**
 * Injectable endpoint overrides.
 *
 * A simulator answers every handled endpoint with its success-scenario payload
 * by default. Overrides force an endpoint to return a custom status/body — the
 * failure scenarios — so error and loading states that are unreachable against
 * a real backend become testable and recordable.
 *
 * Overrides are checked before any route matching. The most recently set
 * override wins over an earlier overlapping one, and setting the same matcher
 * again replaces it rather than stacking.
 */

export interface SimOverride {
  /**
   * HTTP status to return. `>= 400` is an error answer; `204` (or a `2xx`
   * without a body) resolves with no body. Defaults to 500.
   */
  status: number
  /** Response body. For `2xx` it must satisfy the endpoint's schema. */
  body?: unknown
  /** Restrict to one HTTP method (e.g. `"GET"`). Omit to match any method. */
  method?: string
  /** Expire after N matches (e.g. `times: 1` fails the next request once). */
  times?: number
  /** Hold the response pending this long before resolving it. */
  delayMs?: number
}

/** `override()` input: like `SimOverride` with every field optional. */
export type SimOverrideInput = Partial<SimOverride>

/** A path matcher: a substring (matched with `includes`) or a `RegExp`. */
export type SimOverrideMatcher = string | RegExp

export interface SimOverrideEntry {
  /** `str:<substring>` or `re:<source>:<flags>`. */
  matcher: string
  override: SimOverride
  remaining: number
}

export interface SimOverrideRegistry {
  /** Register (or replace) the override for this matcher. */
  set(matcher: SimOverrideMatcher, override: SimOverrideInput): void
  /** Remove the override registered for this matcher. */
  clear(matcher: SimOverrideMatcher): void
  /** Remove every override (back to the pure success scenario). */
  clearAll(): void
  /** Snapshot of active overrides, most recent first. */
  list(): SimOverrideEntry[]
  /**
   * The override that handles this request, or `null`. Consumes one use of a
   * `times`-limited override, so call it exactly once per request. `path`
   * includes the query string.
   */
  match(path: string, method: string): SimOverride | null
}

export interface SimOverrideRegistryOptions {
  /**
   * localStorage key holding `[{matcher, override}]` to load on first match,
   * so a scenario can start with overrides already in place. Only string
   * matchers persist.
   */
  persistKey?: string
  /** Warn about an unreadable persisted list. Defaults to `console.warn`. */
  warn?: (message: string, error: unknown) => void
}

type Entry = {
  key: string
  matcher: SimOverrideMatcher
  override: SimOverride
  remaining: number
}

export const overrideMatcherKey = (matcher: SimOverrideMatcher): string =>
  matcher instanceof RegExp
    ? `re:${matcher.source}:${matcher.flags}`
    : `str:${matcher}`

function normalize(input: SimOverrideInput): SimOverride {
  return {
    status: input.status ?? 500,
    ...(input.body === undefined ? {} : { body: input.body }),
    ...(input.method === undefined ? {} : { method: input.method }),
    ...(input.times === undefined ? {} : { times: input.times }),
    ...(input.delayMs === undefined ? {} : { delayMs: input.delayMs }),
  }
}

function hits(matcher: SimOverrideMatcher, path: string): boolean {
  if (typeof matcher === "string") return path.includes(matcher)
  // A fresh RegExp per test, so a global/sticky flag's lastIndex never leaks
  // between requests.
  return new RegExp(matcher.source, matcher.flags).test(path)
}

const optionalNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === "number" && Number.isFinite(value))

/**
 * Whether a persisted override is safe to register: a `Response`-compatible
 * integer status (or none, defaulting to 500) and correctly typed optional
 * fields, so a stale or hand-edited entry cannot throw at match time.
 */
function isValidPersistedOverride(value: unknown): value is SimOverrideInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const { status, method, times, delayMs } = value as Record<string, unknown>
  if (
    status !== undefined &&
    (typeof status !== "number" ||
      !Number.isInteger(status) ||
      status < 200 ||
      status > 599)
  )
    return false
  if (method !== undefined && typeof method !== "string") return false
  return optionalNumber(times) && optionalNumber(delayMs)
}

export function createOverrideRegistry(
  options: SimOverrideRegistryOptions = {}
): SimOverrideRegistry {
  let entries: Entry[] = []
  let hydrated = false

  const registry: SimOverrideRegistry = {
    set(matcher, input) {
      registry.clear(matcher)
      const override = normalize(input)
      entries.unshift({
        key: overrideMatcherKey(matcher),
        matcher,
        override,
        remaining: override.times ?? Infinity,
      })
    },
    clear(matcher) {
      const key = overrideMatcherKey(matcher)
      entries = entries.filter((entry) => entry.key !== key)
    },
    clearAll() {
      entries = []
    },
    list: () =>
      entries.map((entry) => ({
        matcher: entry.key,
        override: { ...entry.override },
        remaining: entry.remaining,
      })),
    match(path, method) {
      hydrate()
      for (const entry of entries) {
        const want = entry.override.method
        if (want && want.toUpperCase() !== method.toUpperCase()) continue
        if (!hits(entry.matcher, path)) continue
        if (entry.remaining <= 0) {
          // `times: 0` (or a negative count) is already spent: drop it and
          // let an older overlapping override answer instead.
          entries = entries.filter((other) => other !== entry)
          continue
        }
        entry.remaining -= 1
        if (entry.remaining <= 0)
          entries = entries.filter((other) => other !== entry)
        return { ...entry.override }
      }
      return null
    },
  }

  function hydrate(): void {
    if (hydrated) return
    hydrated = true
    if (!options.persistKey || typeof window === "undefined") return
    try {
      const raw = window.localStorage.getItem(options.persistKey)
      if (!raw) return
      const persisted: unknown = JSON.parse(raw)
      if (!Array.isArray(persisted)) return
      for (const entry of [...persisted].reverse()) {
        const matcher = (entry as { matcher?: unknown } | null)?.matcher
        const override = (entry as { override?: unknown } | null)?.override
        if (typeof matcher !== "string" || !matcher) continue
        if (!isValidPersistedOverride(override)) {
          ;(options.warn ?? console.warn)(
            "[simulator] Ignoring invalid persisted endpoint override",
            entry
          )
          continue
        }
        registry.set(matcher, override)
      }
    } catch (error) {
      ;(options.warn ?? console.warn)(
        "[simulator] Ignoring invalid persisted endpoint overrides",
        error
      )
    }
  }

  return registry
}

/** Build the Response an override dictates. */
export function overrideResponse(override: SimOverride): Response {
  const { status, body } = override
  if (status === 204 || (body === undefined && status >= 200 && status < 300))
    return new Response(null, { status })
  return new Response(
    JSON.stringify(
      body === undefined
        ? { error: "forced by simulator override", status }
        : body
    ),
    { status, headers: { "Content-Type": "application/json" } }
  )
}
