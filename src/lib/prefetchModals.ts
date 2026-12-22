import { InlineVoiceRecorder } from "@/components/lazyVoiceRecorder"

/**
 * Prefetch lazy-loaded modal chunks after initial app load.
 * Uses requestIdleCallback to avoid competing with critical resources.
 * Settings is prioritized as it's accessed most frequently.
 */
export function prefetchModals() {
  const prefetch = () => {
    // The microphone first: a tap on it should start recording, not a download
    InlineVoiceRecorder.preload().catch(() => {})
    // Then Settings (most commonly accessed)
    import("@/components/modals/Settings")
    // Then other modals in order of likely usage
    import("@/components/modals/ImageViewer")
    import("@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay")
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    // Fallback for Safari: prefetch quickly after initial render
    setTimeout(prefetch, 300)
  }
}
