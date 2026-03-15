import { Info, X } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"

interface RegionNoticeBannerProps {
  notice: string
  onDismiss?: () => void
}

/**
 * Dismissible info banner shown at the top of the app for Tier 2 users
 * who have some models restricted by region.
 *
 * Once dismissed, stays hidden for the remainder of the session.
 */
const RegionNoticeBanner: Component<RegionNoticeBannerProps> = (props) => {
  const [isDismissed, setIsDismissed] = createSignal(false)

  return (
    <Show when={!isDismissed()}>
      <div
        class="flex items-center gap-3 px-4 py-2.5 bg-blue-500/10 border-b border-blue-500/20 text-sm"
        role="status"
      >
        <Info class="h-4 w-4 text-blue-500 shrink-0" />
        <p class="flex-1 text-foreground/80">{props.notice}</p>
        <button
          type="button"
          onClick={() => {
            setIsDismissed(true)
            props.onDismiss?.()
          }}
          class="shrink-0 p-1 rounded hover:bg-blue-500/10 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Dismiss region notice"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
    </Show>
  )
}

export default RegionNoticeBanner
