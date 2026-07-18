import { queryClient } from "@/lib/queryClient"

/**
 * Dev-only #main-content remount reporter.
 *
 * The app has ONE app-wide `<Suspense fallback={<AppSkeleton/>}>` in
 * FullApp.tsx. If any descendant performs a cold Solid Query `.data` read
 * with that boundary as the nearest one, the entire shell — including
 * `#main-content` — is detached and remounted, losing scroll position and
 * input focus everywhere (see AGENTS.md, "Every top-level surface MUST own
 * its <Suspense> boundary"). This installs the MutationObserver that
 * AGENTS.md previously asked developers to paste manually, so regressions
 * are loud in dev and in the simulator.
 *
 * Caveat: like the stability harness's observer
 * (scripts/tests/simulator-stability-harness.ts), this does NOT special-case
 * genuine route changes. Navigating to a route without a main surface
 * (e.g. /login) legitimately removes #main-content and will also log — treat
 * the report as a regression only when the removal happens without a route
 * change.
 *
 * Only ever called behind `import.meta.env.DEV || import.meta.env.MODE ===
 * "simulator"`, so production builds tree-shake both the call and this
 * module (Vite statically replaces import.meta.env.DEV/MODE, leaving a dead
 * branch Rollup removes).
 */

// Guard against duplicate observers across HMR re-evaluations of this module.
const INSTALLED_FLAG = "__dittoMainContentGuardInstalled"

/** Pending queries with observers and no data — the suspension suspects. */
function pendingQueryKeys(): readonly unknown[][] {
  try {
    return queryClient
      .getQueryCache()
      .getAll()
      .filter(
        (query) =>
          query.state.status === "pending" &&
          query.state.data === undefined &&
          query.getObserversCount() > 0
      )
      .map((query) => [...query.queryKey])
  } catch {
    return []
  }
}

export function installDevMainContentGuard(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return
  const flagged = window as unknown as Record<string, boolean>
  if (flagged[INSTALLED_FLAG]) return

  const root = document.getElementById("root")
  if (!root) return
  flagged[INSTALLED_FLAG] = true

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.removedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue
        const element = node as Element
        if (
          element.id !== "main-content" &&
          !element.querySelector?.("#main-content")
        ) {
          continue
        }
        console.error(
          "[REGRESSION] #main-content remounted — a descendant suspended the app-wide Suspense boundary. " +
            "Find the unguarded cold query .data read (or the query that re-keyed into pending) and guard it " +
            "at the source or add the missing inner <Suspense>. See AGENTS.md.",
          {
            pendingQueries: pendingQueryKeys(),
            href: location.href,
            timestamp: performance.now(),
          }
        )
      }
    }
  })

  observer.observe(root, { childList: true, subtree: true })
}
