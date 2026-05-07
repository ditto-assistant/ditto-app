import { Crown, LayoutGrid, MemoryStick, Skull } from "lucide-solid"

/**
 * Skeleton placeholder for Settings modal while lazy loading.
 * Shows tab bar with 4 tabs and content area placeholders.
 * Uses plain Tailwind divs for guaranteed synchronous rendering.
 * Subtle 2s pulse animation - no aggressive scaling.
 */
export default function SettingsSkeleton() {
  return (
    <div class="flex flex-col h-full">
      {/* Sidebar skeleton - matches desktop Settings tabs */}
      <div class="flex h-full">
        <div class="w-56 shrink-0 border-r border-border bg-muted/20 p-2">
          {/* Account tab (active) */}
          <div class="flex items-center gap-1.5 rounded-md bg-muted px-3 py-2 text-primary">
            <Crown size={16} class="opacity-60" />
            <span class="text-sm font-medium opacity-60">Account</span>
          </div>
          <div class="flex items-center gap-1.5 rounded-md px-3 py-2 text-muted-foreground">
            <LayoutGrid size={16} class="opacity-40" />
            <span class="text-sm opacity-40">Apps</span>
          </div>
          <div class="flex items-center gap-1.5 rounded-md px-3 py-2 text-muted-foreground">
            <MemoryStick size={16} class="opacity-40" />
            <span class="text-sm opacity-40">Memory</span>
          </div>
          <div class="flex items-center gap-1.5 rounded-md px-3 py-2 text-muted-foreground">
            <Skull size={16} class="opacity-40" />
            <span class="text-sm opacity-40">Danger Zone</span>
          </div>
        </div>

        {/* Content area - Account tab skeleton (default view) */}
        <div class="flex-1 p-4 space-y-6 overflow-auto">
          {/* Subscription status card skeleton */}
          <div class="border border-border rounded-lg p-4 space-y-4">
            <div class="flex items-center gap-3">
              <div class="h-10 w-10 bg-muted/60 rounded-full animate-skeleton-pulse" />
              <div class="flex-1 space-y-2">
                <div class="h-5 w-32 bg-muted/60 rounded animate-skeleton-pulse" />
                <div class="h-4 w-48 bg-muted/60 rounded animate-skeleton-pulse" />
              </div>
            </div>
            <div class="h-px bg-border" />
            <div class="grid grid-cols-2 gap-4">
              <div class="space-y-1">
                <div class="h-3 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
                <div class="h-5 w-24 bg-muted/60 rounded animate-skeleton-pulse" />
              </div>
              <div class="space-y-1">
                <div class="h-3 w-20 bg-muted/60 rounded animate-skeleton-pulse" />
                <div class="h-5 w-28 bg-muted/60 rounded animate-skeleton-pulse" />
              </div>
            </div>
          </div>

          {/* Token balance card skeleton */}
          <div class="border border-border rounded-lg p-4 space-y-3">
            <div class="flex items-center justify-between">
              <div class="h-5 w-28 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-8 w-20 bg-muted/60 rounded-md animate-skeleton-pulse" />
            </div>
            <div class="h-2 w-full bg-muted/60 rounded-full animate-skeleton-pulse" />
            <div class="flex justify-between">
              <div class="h-4 w-24 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="h-4 w-16 bg-muted/60 rounded animate-skeleton-pulse" />
            </div>
          </div>

          {/* Action buttons skeleton */}
          <div class="space-y-3">
            <div class="h-10 w-full bg-muted/60 rounded-md animate-skeleton-pulse" />
            <div class="h-10 w-full bg-muted/60 rounded-md animate-skeleton-pulse" />
          </div>

          {/* Theme/preferences section skeleton */}
          <div class="border border-border rounded-lg p-4 space-y-4">
            <div class="h-5 w-24 bg-muted/60 rounded animate-skeleton-pulse" />
            <div class="flex gap-3">
              <div class="h-10 w-20 bg-muted/60 rounded-md animate-skeleton-pulse" />
              <div class="h-10 w-20 bg-muted/60 rounded-md animate-skeleton-pulse" />
              <div class="h-10 w-20 bg-muted/60 rounded-md animate-skeleton-pulse" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
