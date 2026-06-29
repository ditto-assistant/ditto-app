import { createSignal, JSX, onMount, Show } from "solid-js"
import { useOnboarding } from "@/hooks/useOnboarding"
import { cn } from "@/lib/utils"

interface FeatureTooltipProps {
  /** Unique ID for this feature tip */
  featureId: string
  /** Short tip text shown in the callout */
  tip: string
  /** Where the tooltip appears relative to the trigger */
  placement?: "top" | "bottom" | "left" | "right"
  children: JSX.Element
}

/**
 * Wraps a UI element and shows a one-time "pulsing dot + tip" the first time
 * a user hovers over or focuses it (Phase 3 onboarding).
 *
 * Once the tip is dismissed or the feature is used, it is never shown again.
 */
export default function FeatureTooltip(props: FeatureTooltipProps) {
  const { step, dismissed, isFeatureSeen, markFeatureSeen } = useOnboarding()
  const [tipOpen, setTipOpen] = createSignal(false)
  const [mounted, setMounted] = createSignal(false)

  onMount(() => setMounted(true))

  // Only show feature-discovery tips in phase 3+ (step >= 2, after the first
  // message celebration), not dismissed, not yet seen. Showing at step >= 1
  // surfaced them during phase 2, before the user had sent a message.
  const shouldShow = () =>
    mounted() && step() >= 2 && !dismissed() && !isFeatureSeen(props.featureId)

  const handleShow = () => {
    if (!shouldShow()) return
    setTipOpen(true)
  }

  const handleHide = () => {
    if (tipOpen()) {
      markFeatureSeen(props.featureId)
      setTipOpen(false)
    }
  }

  const placementClasses = () => {
    switch (props.placement ?? "top") {
      case "bottom":
        return "top-full mt-2 left-1/2 -translate-x-1/2"
      case "left":
        return "right-full mr-2 top-1/2 -translate-y-1/2"
      case "right":
        return "left-full ml-2 top-1/2 -translate-y-1/2"
      default: // top
        return "bottom-full mb-2 left-1/2 -translate-x-1/2"
    }
  }

  return (
    <span
      class="relative inline-flex"
      onMouseEnter={handleShow}
      onMouseLeave={handleHide}
      onFocus={handleShow}
      onBlur={handleHide}
    >
      {props.children}

      {/* Pulsing indicator dot — visible before hover */}
      <Show when={shouldShow() && !tipOpen()}>
        <span
          aria-hidden="true"
          class="pointer-events-none absolute -right-0.5 -top-0.5 flex h-2 w-2"
        >
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
          <span class="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
        </span>
      </Show>

      {/* Tooltip callout */}
      <Show when={tipOpen()}>
        <span
          role="tooltip"
          class={cn(
            "pointer-events-none absolute z-50 whitespace-nowrap rounded-lg px-3 py-1.5",
            "bg-gray-900 text-white text-xs border border-blue-500/60",
            "shadow-lg shadow-blue-500/20",
            "motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-150",
            placementClasses()
          )}
        >
          {props.tip}
        </span>
      </Show>
    </span>
  )
}
