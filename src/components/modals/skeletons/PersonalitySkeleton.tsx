import { Skeleton } from "@kobalte/core/skeleton"

/**
 * Skeleton placeholder for Personality Assessments modal while lazy loading.
 * Shows header area and assessment card placeholders.
 */
export default function PersonalitySkeleton() {
  return (
    <div class="flex flex-col h-full p-4 sm:p-6">
      {/* Header skeleton */}
      <div class="flex items-start justify-between mb-6 gap-3">
        <div class="flex-1 space-y-2">
          <Skeleton class="h-7 w-64" radius={4} animate />
          <Skeleton class="h-4 w-48" radius={4} animate />
        </div>
        <Skeleton class="h-8 w-8" radius={4} animate />
      </div>

      {/* Update card skeleton */}
      <div class="p-4 sm:p-6 border-2 border-dashed border-border rounded-lg mb-6">
        <div class="flex items-center gap-4">
          <Skeleton class="h-12 w-12 shrink-0" radius={12} animate />
          <div class="flex-1 space-y-2">
            <Skeleton class="h-5 w-48" radius={4} animate />
            <Skeleton class="h-4 w-64" radius={4} animate />
          </div>
          <Skeleton class="h-9 w-28 shrink-0" radius={6} animate />
        </div>
      </div>

      {/* Assessment cards skeleton */}
      <div class="space-y-6">
        {/* Card 1 */}
        <div class="border border-border rounded-lg shadow-sm overflow-hidden">
          <Skeleton class="h-2 w-full" animate />
          <div class="p-4 sm:p-6 space-y-4">
            <div class="flex items-center gap-4">
              <Skeleton class="h-12 w-12 shrink-0" radius={12} animate />
              <div class="flex-1 space-y-2">
                <Skeleton class="h-5 w-36" radius={4} animate />
                <Skeleton class="h-4 w-56" radius={4} animate />
              </div>
            </div>
            <div class="bg-muted/30 rounded-lg p-4">
              <div class="flex items-center gap-4">
                <Skeleton class="h-16 w-16 shrink-0" radius={8} animate />
                <div class="flex-1 space-y-2">
                  <Skeleton class="h-4 w-32" radius={4} animate />
                  <Skeleton class="h-3 w-full" radius={4} animate />
                  <Skeleton class="h-3 w-full" radius={4} animate />
                  <Skeleton class="h-3 w-3/4" radius={4} animate />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2 */}
        <div class="border border-border rounded-lg shadow-sm overflow-hidden">
          <Skeleton class="h-2 w-full" animate />
          <div class="p-4 sm:p-6 space-y-4">
            <div class="flex items-center gap-4">
              <Skeleton class="h-12 w-12 shrink-0" radius={12} animate />
              <div class="flex-1 space-y-2">
                <Skeleton class="h-5 w-40" radius={4} animate />
                <Skeleton class="h-4 w-48" radius={4} animate />
              </div>
            </div>
            <div class="bg-muted/30 rounded-lg p-4">
              <div class="flex justify-center mb-3">
                <Skeleton class="h-10 w-32" radius={20} animate />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <Skeleton class="h-8 w-full" radius={4} animate />
                <Skeleton class="h-8 w-full" radius={4} animate />
                <Skeleton class="h-8 w-full" radius={4} animate />
                <Skeleton class="h-8 w-full" radius={4} animate />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
