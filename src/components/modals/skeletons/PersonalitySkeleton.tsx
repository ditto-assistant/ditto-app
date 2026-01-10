/**
 * Skeleton placeholder for Personality Assessments modal while lazy loading.
 * Shows header area and assessment card placeholders.
 * Uses plain Tailwind divs for guaranteed synchronous rendering.
 * Subtle 2s pulse animation - no aggressive scaling.
 */
export default function PersonalitySkeleton() {
  return (
    <div class="flex flex-col h-full p-4 sm:p-6">
      {/* Header skeleton */}
      <div class="flex items-start justify-between mb-6 gap-3">
        <div class="flex-1 space-y-2">
          <div class="h-7 w-64 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="h-4 w-48 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        </div>
        <div class="h-8 w-8 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      </div>

      {/* Update card skeleton */}
      <div class="p-4 sm:p-6 border-2 border-dashed border-border rounded-lg mb-6">
        <div class="flex items-center gap-4">
          <div class="h-12 w-12 shrink-0 bg-muted/60 rounded-xl animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="flex-1 space-y-2">
            <div class="h-5 w-48 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
            <div class="h-4 w-64 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
          </div>
          <div class="h-9 w-28 shrink-0 bg-muted/60 rounded-md animate-[pulse_2s_ease-in-out_infinite]" />
        </div>
      </div>

      {/* Assessment cards skeleton */}
      <div class="space-y-6">
        {/* Card 1 */}
        <div class="border border-border rounded-lg shadow-sm overflow-hidden">
          <div class="h-2 w-full bg-muted/60 animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="p-4 sm:p-6 space-y-4">
            <div class="flex items-center gap-4">
              <div class="h-12 w-12 shrink-0 bg-muted/60 rounded-xl animate-[pulse_2s_ease-in-out_infinite]" />
              <div class="flex-1 space-y-2">
                <div class="h-5 w-36 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="h-4 w-56 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
              </div>
            </div>
            <div class="bg-muted/30 rounded-lg p-4">
              <div class="flex items-center gap-4">
                <div class="h-16 w-16 shrink-0 bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="flex-1 space-y-2">
                  <div class="h-4 w-32 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                  <div class="h-3 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                  <div class="h-3 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                  <div class="h-3 w-3/4 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2 */}
        <div class="border border-border rounded-lg shadow-sm overflow-hidden">
          <div class="h-2 w-full bg-muted/60 animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="p-4 sm:p-6 space-y-4">
            <div class="flex items-center gap-4">
              <div class="h-12 w-12 shrink-0 bg-muted/60 rounded-xl animate-[pulse_2s_ease-in-out_infinite]" />
              <div class="flex-1 space-y-2">
                <div class="h-5 w-40 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="h-4 w-48 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
              </div>
            </div>
            <div class="bg-muted/30 rounded-lg p-4">
              <div class="flex justify-center mb-3">
                <div class="h-10 w-32 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div class="h-8 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="h-8 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="h-8 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
                <div class="h-8 w-full bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
