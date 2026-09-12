/**
 * TEMPORARY DIAGNOSTIC — never merge. Simulator-mode shim for
 * `@tanstack/solid-query`, aliased in vite.config.ts.
 *
 * Why a shim rather than per-call-site edits: there are 47 direct
 * `useQuery`/`useInfiniteQuery` call sites outside `useDittoQuery`, and the
 * detector in `useDittoQuery` covers none of them. Those uncovered classes are
 * exactly where the remaining candidates live — `chatQueue` (useQuery in
 * ChatFeed) and `composio-apps` (useInfiniteQuery) among them. One wrapper
 * covers all 47.
 *
 * What it detects: solid-query's proxy (`build/dev.js:277`) returns the
 * SUSPENDING `queryResource()` only when `state.data === undefined`, and the
 * non-suspending `queryResource.latest` otherwise. `state.data === undefined`
 * is observable from out here as `getQueryData(key) === undefined`, so a
 * `.data` read in that condition IS a read on the suspending branch.
 *
 * Reported distinctions, because collapsing them is what produced five dead
 * ends: `scope=render` (stack contains createMemo) can suspend; `scope=effect`
 * (runUserEffects, no createMemo) cannot; `status=success` with data present is
 * the `.latest` subscribing form, which registers without suspending now.
 *
 * Imports the real implementation by FILESYSTEM path, not by package subpath:
 * the package's `exports` map publishes no `./build/dev.js` entry, so a bare
 * deep import fails to resolve at runtime (Vite honours exports) — it returned
 * a 500 and broke the app. A relative path bypasses exports resolution, and the
 * alias's EXACT find means this import is not rewritten, so there is no
 * circularity.
 *
 * console.error because the harness forwards page console only for type
 * "error" (simulator-stability-harness.ts:6167); console errors are not
 * tracked by trackPageIssues, so this cannot fail a scenario.
 */
export * from "../../node_modules/@tanstack/solid-query/build/dev.js"
import {
  useInfiniteQuery as realUseInfiniteQuery,
  useQuery as realUseQuery,
  useQueryClient,
} from "../../node_modules/@tanstack/solid-query/build/dev.js"

// Load marker: proves the alias is in effect. If this never appears, the shim
// is not being used (Vite dep pre-bundling can resolve the package from
// .vite-simulator/deps and bypass resolve.alias) and every silence below is
// meaningless rather than informative.
try {
  console.error("[SHIM-ALIVE] solid-query shim loaded")
} catch {
  /* diagnostic only */
}

import { untrack } from "solid-js"
import { allow, cacheOnly, nearestBoundary } from "./boundaryId"

const report = (kind: string, key: unknown, status: unknown) => {
  try {
    const raw = new Error().stack ?? ""
    const frames = raw.split("\n").slice(2, 12)
    const scope =
      frames.some((f) => f.includes("createMemo")) ||
      !frames.some((f) => f.includes("runUserEffects"))
        ? "render"
        : "effect"
    // useDittoQuery calls the shimmed useQuery internally, so its reads pass
    // through BOTH wrappers. Its own detector already reports them with richer
    // context; skip them here rather than double-logging.
    if (frames.some((f) => f.includes("useDittoQuery"))) return
    const site =
      frames
        .find((f) => f.includes("/src/") && !f.includes("solidQueryShim"))
        ?.trim()
        .replace(/^at\s+/, "") ?? "?"
    const boundary = nearestBoundary()
    if (!allow(`dir|${kind}|${JSON.stringify(key)}|${boundary}|${scope}`))
      return
    console.error(
      `[DIRECT-QUERY-READ ${kind} scope=${scope} ${boundary}] key=${JSON.stringify(key)} ` +
        `status=${String(status)} t=${Math.round(performance.now())}ms ${site} | ` +
        frames
          .map((f) => f.trim())
          .join(" | ")
          .slice(0, 400)
    )
  } catch {
    /* diagnostic only */
  }
}

const instrument = <T extends object>(
  result: T,
  keyOf: () => unknown,
  client: { getQueryData: (key: readonly unknown[]) => unknown },
  kind: string
): T =>
  new Proxy(result, {
    get(target, prop, receiver) {
      if (prop === "data") {
        try {
          const key = keyOf() as readonly unknown[] | undefined
          if (key) {
            // Registrations (data present, `.latest` form) matter as much as
            // suspends: the subscription is what re-suspends the boundary on a
            // later transition.
            const committed = client.getQueryData(key)
            report(
              committed === undefined ? `${kind}/susp` : `${kind}/reg`,
              key,
              Reflect.get(target, "status")
            )
          }
        } catch {
          /* diagnostic only */
        }
      }
      if (prop === "data") {
        try {
          const key = keyOf() as readonly unknown[] | undefined
          if (key && cacheOnly(key))
            return untrack(() => Reflect.get(target, "data"))
        } catch {
          /* diagnostic only */
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })

const enabled = () =>
  import.meta.env.DEV || import.meta.env.MODE === "simulator"

export function useQuery(...args: Parameters<typeof realUseQuery>) {
  const client = useQueryClient()
  let lastKey: unknown
  const [optionsFn, ...rest] = args
  const wrappedOptions = ((...a: unknown[]) => {
    const resolved = (optionsFn as (...x: unknown[]) => { queryKey?: unknown })(
      ...a
    )
    lastKey = resolved?.queryKey
    return resolved
  }) as typeof optionsFn
  const result = realUseQuery(wrappedOptions, ...rest)
  if (!enabled()) return result
  return instrument(result, () => lastKey, client, "useQuery")
}

export function useInfiniteQuery(
  ...args: Parameters<typeof realUseInfiniteQuery>
) {
  const client = useQueryClient()
  let lastKey: unknown
  const [optionsFn, ...rest] = args
  const wrappedOptions = ((...a: unknown[]) => {
    const resolved = (optionsFn as (...x: unknown[]) => { queryKey?: unknown })(
      ...a
    )
    lastKey = resolved?.queryKey
    return resolved
  }) as typeof optionsFn
  const result = realUseInfiniteQuery(wrappedOptions, ...rest)
  if (!enabled()) return result
  return instrument(result, () => lastKey, client, "useInfiniteQuery")
}
