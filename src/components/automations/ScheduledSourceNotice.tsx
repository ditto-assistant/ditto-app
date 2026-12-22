import { T } from "@/i18n"

// A run timestamp establishes execution time only. Neither run schema
// carries a verified observation time for the sources behind the result.
export function ScheduledSourceNotice() {
  return (
    <p class="mb-2 text-sm text-muted-foreground">
      <T>
        Source freshness unverified. Check when the source was last updated
        before relying on this result.
      </T>
    </p>
  )
}
