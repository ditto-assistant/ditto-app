import { Skeleton } from "@kobalte/core/skeleton"

/**
 * Skeleton placeholder for Settings modal while lazy loading.
 * Shows tab bar skeleton + content area skeleton.
 */
export default function SettingsSkeleton() {
  return (
    <div class="flex flex-col h-full">
      {/* Tab bar skeleton */}
      <div class="flex gap-2 px-2 py-3 border-b border-border">
        <Skeleton class="h-8 w-20" radius={4} animate />
        <Skeleton class="h-8 w-20" radius={4} animate />
        <Skeleton class="h-8 w-20" radius={4} animate />
        <Skeleton class="h-8 w-24" radius={4} animate />
      </div>

      {/* Content area skeleton */}
      <div class="flex-1 p-4 space-y-4">
        {/* Section header */}
        <Skeleton class="h-6 w-40" radius={4} animate />

        {/* Card-like content blocks */}
        <div class="space-y-3">
          <Skeleton class="h-16 w-full" radius={8} animate />
          <Skeleton class="h-16 w-full" radius={8} animate />
          <Skeleton class="h-16 w-full" radius={8} animate />
        </div>

        {/* Action button */}
        <Skeleton class="h-10 w-32" radius={6} animate />
      </div>
    </div>
  )
}
