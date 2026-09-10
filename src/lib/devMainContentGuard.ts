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
 * Boot churn is suppressed: during initial load the skeleton→content swap
 * legitimately replaces #main-content within the first moments of mount, so
 * removals are only reported when the removed instance had been attached for
 * at least STABLE_ATTACH_MS. A real regression inside that first window goes
 * unreported — acceptable, since the failure mode we guard (losing a user's
 * scroll/focus mid-session) requires the shell to have been up long enough
 * for the user to have state worth losing.
 *
 * Only ever called behind `import.meta.env.DEV || import.meta.env.MODE ===
 * "simulator"`, so production builds tree-shake both the call and this
 * module (Vite statically replaces import.meta.env.DEV/MODE, leaving a dead
 * branch Rollup removes).
 */

// Guard against duplicate observers across HMR re-evaluations of this module.
const INSTALLED_FLAG = "__dittoMainContentGuardInstalled"

/** Reports are buffered here so a harness can read them after the fact. */
const REPORT_BUFFER = "__dittoMainContentRemounts"

// Removals of a #main-content younger than this are boot/transition churn
// (measured ~135ms after page load in the simulator), not a regression.
const STABLE_ATTACH_MS = 2000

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

  let mainContentAttachedAt: number | null = document.getElementById(
    "main-content"
  )
    ? performance.now()
    : null
  let pageIsUnloading = false

  // Closing a Playwright page (or a real browser tab) tears down #root and
  // removes #main-content by definition. That is not a Suspense remount. The
  // pagehide signal lands before DOM teardown and is restored on a bfcache
  // pageshow, so runtime removals remain observable without page-close noise.
  window.addEventListener("pagehide", () => {
    pageIsUnloading = true
  })
  window.addEventListener("pageshow", () => {
    pageIsUnloading = false
  })

  const containsMainContent = (node: Node): boolean => {
    if (node.nodeType !== Node.ELEMENT_NODE) return false
    const element = node as Element
    return (
      element.id === "main-content" ||
      !!element.querySelector?.("#main-content")
    )
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (containsMainContent(node)) {
          mainContentAttachedAt = performance.now()
        }
      }
      for (const node of mutation.removedNodes) {
        if (!containsMainContent(node)) continue
        if (pageIsUnloading) continue
        const attachedAt = mainContentAttachedAt
        mainContentAttachedAt = null
        // Boot/transition churn: the skeleton→content swap replaces a
        // freshly-attached #main-content; only a settled shell counts.
        if (
          attachedAt === null ||
          performance.now() - attachedAt < STABLE_ATTACH_MS
        ) {
          continue
        }
        const report = {
          pendingQueries: pendingQueryKeys(),
          href: location.href,
          timestamp: performance.now(),
        }
        // Also buffered on window: the console prints the key list as a
        // collapsed array, which cannot be read from a harness or an
        // automated browser session — the reason this regression went
        // undiagnosed while being plainly reported.
        const buffer = flagged as unknown as Record<string, unknown[]>
        if (!Array.isArray(buffer[REPORT_BUFFER])) buffer[REPORT_BUFFER] = []
        ;(buffer[REPORT_BUFFER] as unknown[]).push(report)
        console.error(
          "[REGRESSION] #main-content remounted while the shell was settled. " +
            "Two causes produce this, and the pending queries below only hint at which: " +
            "(1) a descendant suspended the app-wide <Suspense> — find the unguarded cold " +
            "query .data read (or one that re-keyed into pending), guard it at the source, or " +
            "add the missing inner boundary; (2) a gate above the shell swapped it out with a " +
            "plain <Show>/<Switch> — e.g. useV2Access() answering 'resolving' again after a " +
            "features reset. A gate must latch its last known answer rather than fall back to " +
            "its loading arm mid-session; untracking a .data read does nothing for that case. " +
            "See AGENTS.md.",
          report
        )
      }
    }
  })

  observer.observe(root, { childList: true, subtree: true })
}
