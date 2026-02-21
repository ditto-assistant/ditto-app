/**
 * Skeleton placeholder for Memories Dashboard modal while lazy loading.
 * Matches the new dashboard home layout: search bar, stats, subject chips, memory list.
 * Uses plain Tailwind divs for guaranteed synchronous rendering.
 */
export default function MemoriesSkeleton() {
  return (
    <div class="flex flex-col h-full bg-background">
      {/* Search bar skeleton */}
      <div class="p-3 border-b border-border">
        <div class="h-10 w-full bg-muted/60 rounded-lg animate-skeleton-pulse" />
      </div>

      {/* Stats bar skeleton */}
      <div class="px-4 py-3 bg-muted/30 border-b border-border">
        <div class="flex items-center gap-4">
          <div class="h-4 w-28 bg-muted/60 rounded animate-skeleton-pulse" />
          <div class="h-4 w-24 bg-muted/60 rounded animate-skeleton-pulse" />
        </div>
      </div>

      {/* Subject chips skeleton */}
      <div class="px-4 pt-4 pb-2">
        <div class="h-3 w-20 bg-muted/60 rounded mb-2 animate-skeleton-pulse" />
        <div class="flex flex-wrap gap-1.5">
          <div class="h-7 w-24 bg-muted/60 rounded-full animate-skeleton-pulse" />
          <div class="h-7 w-20 bg-muted/60 rounded-full animate-skeleton-pulse" />
          <div class="h-7 w-28 bg-muted/60 rounded-full animate-skeleton-pulse" />
          <div class="h-7 w-16 bg-muted/60 rounded-full animate-skeleton-pulse" />
          <div class="h-7 w-22 bg-muted/60 rounded-full animate-skeleton-pulse" />
        </div>
      </div>

      {/* Recent memories skeleton */}
      <div class="px-4 pt-3 pb-4 flex-1 overflow-hidden">
        <div class="h-3 w-28 bg-muted/60 rounded mb-2 animate-skeleton-pulse" />
        <div class="space-y-2">
          {/* Memory card 1 */}
          <div class="bg-card border border-border rounded-lg p-3 space-y-2">
            <div class="h-4 w-5/6 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="h-3 w-3/4 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="flex gap-2">
              <div class="h-3 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-5 w-16 bg-muted/60 rounded-full animate-skeleton-pulse" />
            </div>
          </div>
          {/* Memory card 2 */}
          <div class="bg-card border border-border rounded-lg p-3 space-y-2">
            <div class="h-4 w-4/5 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="h-3 w-2/3 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="flex gap-2">
              <div class="h-3 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-5 w-20 bg-muted/60 rounded-full animate-skeleton-pulse" />
            </div>
          </div>
          {/* Memory card 3 */}
          <div class="bg-card border border-border rounded-lg p-3 space-y-2">
            <div class="h-4 w-3/4 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="h-3 w-1/2 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="flex gap-2">
              <div class="h-3 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-5 w-14 bg-muted/60 rounded-full animate-skeleton-pulse" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
