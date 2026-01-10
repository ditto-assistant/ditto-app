/**
 * Skeleton placeholder for Memories Dashboard modal while lazy loading.
 * Shows search bar, subject selector, and memory list placeholders.
 * Uses plain Tailwind divs for guaranteed synchronous rendering.
 * Subtle 2s pulse animation - no aggressive scaling.
 */
export default function MemoriesSkeleton() {
  return (
    <div class="flex flex-col h-full p-4">
      {/* Search bar skeleton */}
      <div class="flex gap-3 mb-4">
        <div class="h-10 flex-1 bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-10 w-10 bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite]" />
      </div>

      {/* Subject selector chips skeleton */}
      <div class="flex gap-2 mb-4 overflow-x-auto">
        <div class="h-8 w-24 shrink-0 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-8 w-20 shrink-0 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-8 w-28 shrink-0 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-8 w-16 shrink-0 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
      </div>

      {/* Memory cards skeleton */}
      <div class="flex-1 space-y-3">
        <div class="p-4 border border-border/50 rounded-lg space-y-2">
          <div class="flex items-center gap-2">
            <div class="h-4 w-4 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
            <div class="h-4 w-32 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          </div>
          <div class="h-4 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="h-4 w-3/4 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        </div>

        <div class="p-4 border border-border/50 rounded-lg space-y-2">
          <div class="flex items-center gap-2">
            <div class="h-4 w-4 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
            <div class="h-4 w-28 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          </div>
          <div class="h-4 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="h-4 w-2/3 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        </div>

        <div class="p-4 border border-border/50 rounded-lg space-y-2">
          <div class="flex items-center gap-2">
            <div class="h-4 w-4 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
            <div class="h-4 w-36 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          </div>
          <div class="h-4 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="h-4 w-4/5 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        </div>
      </div>
    </div>
  )
}
