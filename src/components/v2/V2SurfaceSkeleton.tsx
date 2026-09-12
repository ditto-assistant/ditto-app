import { nearestBoundary } from "@/diag/boundaryId"
import { diagPageTag } from "@/lib/devMainContentGuard"
export default function V2SurfaceSkeleton() {
  // TEMPORARY DIAGNOSTIC — never merge.
  //
  // busy= carries status/fetchStatus per query on purpose. `pending/fetching`
  // is a query actively transitioning — what a reset or an invalidate causes —
  // while `pending/idle` is merely cold or disabled and has been so for a
  // while. A bare name list cannot tell a trigger from background, which is
  // the same error as counting evictions instead of post-mark evictions.
  //
  // Every render of this fallback is
  // a Suspense boundary showing it. Correlate these lines with the
  // FEED-DETACH lines by page= and t=: if a feed-evicting replaceChild
  // carries a SKELETON-RENDER at the same t=, the eviction IS a fallback
  // swap, and the arriving non-feed node is this skeleton.
  //
  // NOT classified by whether .chat-feed-container is present: this body
  // runs BEFORE insertExpression swaps the DOM, so the feed is always
  // still there and such a test mislabels every real shell flip. That
  // error is why an earlier capture reported zero in-window shell flips.
  try {
    console.error(
      `[SKELETON-RENDER which=v2surface ${nearestBoundary()} page=${diagPageTag()} ` +
        `t=${Math.round(performance.now())}ms busy=${
          (
            window as unknown as {
              __dittoSimulator?: {
                queryStates: () => Array<{
                  queryKey: unknown[]
                  status: string
                  fetchStatus: string
                }>
              }
            }
          ).__dittoSimulator
            ?.queryStates()
            .filter((q) => q.status !== "success" || q.fetchStatus !== "idle")
            .map((q) => `${String(q.queryKey[0])}:${q.status}/${q.fetchStatus}`)
            .join(",") ?? "n/a"
        }]`
    )
  } catch {
    /* diagnostic only */
  }
  return (
    <div class="v2-surface-skeleton" aria-hidden="true">
      <div class="v2-skeleton-action" />
      <div class="v2-skeleton-search" />
      <div class="v2-skeleton-segment" />
      <div class="v2-skeleton-rows">
        <div />
        <div />
        <div />
      </div>
    </div>
  )
}
