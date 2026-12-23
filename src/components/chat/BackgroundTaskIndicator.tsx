import { msg, useT } from "@/i18n"

interface BackgroundTaskIndicatorProps {
  label?: string
}

/**
 * Subtle in-progress indicator shown above the composer while Ditto has work
 * running in the background for the current thread (DITTO-3155). Intentionally
 * carries no task list, counts, or management controls.
 */
export default function BackgroundTaskIndicator(
  props: BackgroundTaskIndicatorProps
) {
  const t = useT()
  const displayLabel = () =>
    props.label?.trim() || t(msg("Working in the background…"))

  return (
    <div
      class="background-task-indicator"
      role="status"
      aria-live="polite"
      data-testid="background-task-indicator"
    >
      <span class="background-task-indicator-dot" aria-hidden="true" />
      <span class="background-task-indicator-label">{displayLabel()}</span>
    </div>
  )
}
