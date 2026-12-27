import { InlineVoiceRecorder } from "@/components/lazyVoiceRecorder"
import { whenIdle } from "@/lib/whenIdle"

/** One settings page per idle period, so loading them never adds up to a stall. */
async function prefetchSettingsPages() {
  const { preloadSettingsPage, settingsPageTabs } =
    await import("@/components/modals/Settings/settingsPages")
  for (const tab of settingsPageTabs) {
    await new Promise<void>((resolve) => whenIdle(resolve))
    await preloadSettingsPage(tab)
  }
}

/**
 * Prefetch lazy-loaded modal chunks after initial app load.
 * Uses requestIdleCallback to avoid competing with critical resources.
 * Settings is prioritized as it's accessed most frequently.
 */
export function prefetchModals() {
  whenIdle(() => {
    // The microphone first: a tap on it should start recording, not a download
    InlineVoiceRecorder.preload().catch(() => {})
    // Then Settings (most commonly accessed)
    import("@/components/modals/Settings")
      .then(prefetchSettingsPages)
      .catch(() => {})
    // Then other modals in order of likely usage
    import("@/components/modals/ImageViewer")
    import("@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay")
  })
}
