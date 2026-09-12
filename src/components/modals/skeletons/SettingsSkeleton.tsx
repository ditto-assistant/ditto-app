import { nearestBoundary } from "@/diag/boundaryId"
import { diagPageTag } from "@/lib/devMainContentGuard"
import { msg, useT } from "@/i18n"

/**
 * Skeleton placeholder for the settings surface while lazy loading.
 * The persistent app sidebar already owns settings navigation, so this
 * fallback intentionally avoids rendering any tab labels or icons.
 */
export default function SettingsSkeleton() {
  // TEMPORARY DIAGNOSTIC — never merge. Every render of this fallback is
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
      `[SKELETON-RENDER which=settings ${nearestBoundary()} page=${diagPageTag()} ` +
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
  const t = useT()
  return (
    <div
      class="flex h-full min-h-0 flex-col bg-background text-foreground"
      role="status"
      aria-label={t(msg("Loading settings"))}
    >
      <div class="min-h-0 flex-1 overflow-hidden p-6">
        <div class="mx-auto flex h-full max-w-5xl flex-col gap-8">
          <div class="space-y-3">
            <div class="h-7 w-36 rounded bg-muted/70 animate-skeleton-pulse" />
            <div class="h-4 w-56 rounded bg-muted/55 animate-skeleton-pulse" />
          </div>

          <div class="flex items-center justify-between gap-4 border-b border-border pb-6">
            <div class="flex min-w-0 items-center gap-4">
              <div class="h-14 w-14 shrink-0 rounded-full bg-muted/65 animate-skeleton-pulse" />
              <div class="min-w-0 space-y-2">
                <div class="h-5 w-32 rounded bg-muted/65 animate-skeleton-pulse" />
                <div class="h-4 w-52 rounded bg-muted/50 animate-skeleton-pulse" />
              </div>
            </div>
            <div class="h-9 w-24 shrink-0 rounded-md bg-muted/55 animate-skeleton-pulse" />
          </div>

          <div class="space-y-5">
            <div class="space-y-2">
              <div class="h-5 w-28 rounded bg-muted/65 animate-skeleton-pulse" />
              <div class="h-4 w-32 rounded bg-muted/50 animate-skeleton-pulse" />
            </div>
            <div class="space-y-2">
              <div class="h-5 w-24 rounded bg-muted/65 animate-skeleton-pulse" />
              <div class="h-4 w-72 max-w-full rounded bg-muted/50 animate-skeleton-pulse" />
            </div>
            <div class="space-y-2">
              <div class="h-5 w-16 rounded bg-muted/65 animate-skeleton-pulse" />
              <div class="h-12 w-full rounded-md border border-dashed border-border bg-muted/25 animate-skeleton-pulse" />
            </div>
          </div>

          <div class="mt-auto border-t border-border pt-6">
            <div class="flex items-center justify-between gap-4">
              <div class="space-y-2">
                <div class="h-5 w-32 rounded bg-muted/65 animate-skeleton-pulse" />
                <div class="h-4 w-96 max-w-full rounded bg-muted/45 animate-skeleton-pulse" />
              </div>
              <div class="h-8 w-20 rounded-md bg-muted/55 animate-skeleton-pulse" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
