/**
 * TEMPORARY DIAGNOSTIC — never merge.
 *
 * Nearest-boundary identity for a synchronous read, without touching Solid
 * internals. `getOwner` is a public root export and an Owner carries a
 * `suspense` reference (solid-js signal.d.ts: `suspense?: SuspenseContextType`
 * on Computation/Owner), so walking `owner.owner` upward and taking the first
 * frame that has one identifies the boundary the read would register against.
 * `SuspenseContext` itself is internal and is NOT needed.
 *
 * The boundary object has no name, so names cannot be derived from it. Instead
 * each distinct object gets a stable sequential id from a WeakMap, and the
 * SKELETON fallbacks log their OWN boundary id the same way. A read whose
 * boundary id equals the id logged by V2SurfaceSkeleton registered against that
 * same boundary — a matching test rather than an inference from render counts,
 * which is how shell-versus-settings has been guessed at until now.
 *
 * Two caveats, both deliberate:
 *  - `suspense` is a runtime property read opportunistically. Absence is
 *    reported as `unknown`, never as "no boundary".
 *  - `getOwner()` is only valid in the SAME synchronous instant as the read.
 *    Every caller here is inside a proxy `get` or a component body; any await
 *    or deferred logging between the read and this call would capture the wrong
 *    owner, the same hazard as a snapshot timestamp sampled a tick late.
 */
import { getOwner } from "solid-js"

type MaybeOwner = {
  owner?: MaybeOwner | null
  suspense?: object
  context?: Record<string, unknown> | null
} | null

const ids = new WeakMap<object, number>()
let next = 1

const idOf = (boundary: object): number => {
  const existing = ids.get(boundary)
  if (existing !== undefined) return existing
  ids.set(boundary, next)
  return next++
}

/**
 * Returns `boundary=<id>` plus how many suspense-bearing owners sit above the
 * read (depth disambiguates nesting even when ids have not been seen yet), or
 * `boundary=unknown` when no owner or no `suspense` property is present.
 */
export function nearestBoundary(): string {
  try {
    let owner = getOwner() as MaybeOwner
    if (!owner) return "boundary=unknown depth=0"
    let nearest: number | undefined
    let depth = 0
    while (owner) {
      // Two places Solid keeps it, because `owner.suspense` alone came back
      // empty for EVERY owner — including the fallbacks' own, which is the
      // control that proved the field unavailable rather than the reads
      // boundary-less. dev.js:245 sets `c.suspense = s` only for computations
      // created while a suspense was active, so most owners lack it. The
      // authoritative path is the context map (dev.js:612 reads
      // `Owner.context[context.id]`), and the suspense value is duck-typable:
      // dev.js:827 uses `node.suspense.inFallback` and `.effects`.
      const direct = owner.suspense
      let found: object | undefined =
        direct && typeof direct === "object" ? direct : undefined
      if (!found && owner.context && typeof owner.context === "object") {
        for (const value of Object.values(
          owner.context as Record<string, unknown>
        )) {
          if (
            value &&
            typeof value === "object" &&
            typeof (value as { inFallback?: unknown }).inFallback === "function"
          ) {
            found = value as object
            break
          }
        }
      }
      if (found) {
        depth += 1
        if (nearest === undefined) nearest = idOf(found)
      }
      owner = owner.owner ?? null
    }
    if (nearest === undefined) return "boundary=unknown depth=0"
    return `boundary=${nearest} depth=${depth}`
  } catch {
    return "boundary=unknown depth=0"
  }
}

/**
 * Volume control. Logging every render read produced a 1.9MB report locally,
 * which is unusable in CI and buries the in-window lines. Each distinct
 * signature is emitted at most `cap` times: enough to show a read recurring
 * across the window, few enough to read.
 */
const counts = new Map<string, number>()
export function allow(signature: string, cap = 3): boolean {
  const n = (counts.get(signature) ?? 0) + 1
  counts.set(signature, n)
  return n <= cap
}

/**
 * BISECTION SWITCH — diagnostic only, never shipped.
 *
 * Which query keys are served from committed cache instead of the query proxy's
 * `.data`. `getQueryData` never touches the resource, so a key listed here
 * cannot subscribe a reading memo and therefore cannot re-suspend a boundary on
 * a later transition — while returning the same value, because useDittoQuery
 * applies `transform` inside `queryFn` before storing (useDittoQuery.ts:220)
 * and uses no `select`.
 *
 * This bisects subscriptions WITHOUT deleting hook calls. Deleting them risks a
 * green produced by breaking the scenario's action or assertion rather than by
 * removing the cause; here every hook still mounts, every query still fetches,
 * and the scenario's resets still find their observers.
 *
 *   "all"  — broadest split: no query read can subscribe
 *   []     — baseline: unchanged behaviour
 *   [...]  — narrow to a group after a discriminating result
 */
// STEP 2 — narrowed. Step 1 used "all" and broke three unrelated scenarios
// (settings-apps-google-toggle timed out at 38.5s, repo-mention-keeps-composer,
// v2-connector-message-parity), so its companies-reset green was not
// attributable: the intervention changed behaviour. Cause identified —
// placeholderData is NOT written to the query cache, so a cache-only read
// returns undefined exactly where `.data` would have returned the placeholder.
//
// This group is the scenario's OWN reset sources plus the company-scoped
// queries read around that panel. None of them uses placeholderData, so values
// are unchanged, and nothing outside the companies surface is affected — the
// run-wide FAIL list is the guard that this holds.
// Untrack path OFF: route 2 is the only intervention in this run.
export const CACHE_ONLY: "all" | readonly string[] = []

export function cacheOnly(key: unknown): boolean {
  if (CACHE_ONLY === "all") return true
  const head = Array.isArray(key) ? String(key[0]) : String(key)
  return (CACHE_ONLY as readonly string[]).includes(head)
}

/**
 * ROUTE 2 — NEGATIVE CONTROL. Never run before, and it should have been.
 *
 * Scope is step 2's twelve company-scoped keys: the group that was tested with
 * `untrack` and did NOT fix the scenario (3 in-window evictions, eliminated).
 * All twelve are useDittoQuery-owned, so route 2 genuinely reaches them.
 *
 * The question this answers is whether the MIRROR ITSELF fixes the scenario,
 * independently of which keys it covers. Route 2 does not only remove
 * registration: the mirror is seeded by an untracked read and then fed by a
 * createEffect, whose body runs in the effects queue AFTER render effects. So
 * a mirrored read can deliver its value a beat later than a direct read would,
 * and if that shift is enough to move a read out of the window where a reset
 * has cleared data, the scenario would pass for a reason that has nothing to
 * do with registration.
 *
 *   RED (expected)  -> the mirror is inert on irrelevant keys, so every green
 *                      in the route-2 descent was caused by the keys it
 *                      covered. #2697, #2701 and the LOO pass stand.
 *   GREEN           -> the instrument fixes the scenario by itself. Every
 *                      route-2 green collapses, including #2697's validity
 *                      check, and the localization has to be redone on an
 *                      instrument that holds timing constant.
 *
 * This is the control that the all-three-LOO-green outcome would otherwise be
 * unable to distinguish from a real result: if no single key registers yet
 * mirroring three of them fixes the failure, the mirror is the cause.
 */
export const MIRROR_KEYS: readonly string[] = [
  "companies",
  "companyMembers",
  "companyDomains",
  "companyMetrics",
  "companyInvitations",
  "companyJoinOptions",
  "companyInviteLinks",
  "companyMCPConnectionRequests",
  "companyCredits",
  "companyUsage",
  "companyLifecycle",
  "entitlements",
]

export function mirrorKey(key: unknown): boolean {
  const head = Array.isArray(key) ? String(key[0]) : String(key)
  return MIRROR_KEYS.includes(head)
}
