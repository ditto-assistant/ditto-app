/**
 * Skeleton placeholder for Memories Dashboard modal while lazy loading.
 * Matches SubjectsManagementView layout structure to prevent layout shift.
 * Uses plain Tailwind divs for guaranteed synchronous rendering.
 * Subtle 2s pulse animation - no aggressive scaling.
 */
export default function MemoriesSkeleton() {
  return (
    <div class="flex flex-col h-full bg-background relative memory-dashboard-with-minimap">
      {/* Search bar skeleton - matches SubjectsManagementView search */}
      <div class="p-4 border-b border-border">
        <div class="relative">
          <div class="h-10 w-full bg-muted/60 rounded-lg animate-skeleton-pulse" />
        </div>
      </div>

      {/* Stats bar skeleton */}
      <div class="px-4 py-2 bg-muted/30 border-b border-border">
        <div class="flex items-center gap-4">
          <div class="h-4 w-32 bg-muted/60 rounded animate-skeleton-pulse" />
        </div>
      </div>

      {/* Subject cards skeleton - matches SubjectsManagementView cards */}
      <div class="flex-1 overflow-y-auto p-4 space-y-2">
        {/* Card 1 */}
        <div class="bg-card border border-border rounded-lg p-4 space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 min-w-0 space-y-2">
              <div class="h-5 w-3/4 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-4 w-full bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-3 w-20 bg-muted/60 rounded animate-skeleton-pulse" />
            </div>
            <div class="h-8 w-12 bg-muted/60 rounded animate-skeleton-pulse" />
          </div>
        </div>

        {/* Card 2 */}
        <div class="bg-card border border-border rounded-lg p-4 space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 min-w-0 space-y-2">
              <div class="h-5 w-2/3 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-4 w-5/6 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-3 w-24 bg-muted/60 rounded animate-skeleton-pulse" />
            </div>
            <div class="h-8 w-12 bg-muted/60 rounded animate-skeleton-pulse" />
          </div>
        </div>

        {/* Card 3 */}
        <div class="bg-card border border-border rounded-lg p-4 space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 min-w-0 space-y-2">
              <div class="h-5 w-1/2 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-4 w-3/4 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-3 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
            </div>
            <div class="h-8 w-12 bg-muted/60 rounded animate-skeleton-pulse" />
          </div>
        </div>

        {/* Card 4 */}
        <div class="bg-card border border-border rounded-lg p-4 space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 min-w-0 space-y-2">
              <div class="h-5 w-4/5 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-4 w-2/3 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-3 w-20 bg-muted/60 rounded animate-skeleton-pulse" />
            </div>
            <div class="h-8 w-12 bg-muted/60 rounded animate-skeleton-pulse" />
          </div>
        </div>
      </div>

      {/* Mini-map placeholder skeleton - positioned to match actual docked minimap */}
      <div class="memory-minimap-docked">
        <div class="w-full h-full bg-muted/30 rounded-lg flex items-center justify-center">
          <div class="h-6 w-6 bg-muted/60 rounded-full animate-skeleton-pulse" />
        </div>
      </div>
    </div>
  )
}
