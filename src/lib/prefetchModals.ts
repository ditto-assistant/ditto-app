/**
 * Prefetch lazy-loaded modal chunks after initial app load.
 * Uses requestIdleCallback to avoid competing with critical resources.
 */
export function prefetchModals() {
  const prefetch = () => {
    // Prefetch heavy modal chunks in background
    import("@/components/modals/Settings")
    import("@/components/modals/ImageViewer")
    import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay")
    import("@/components/modals/MemoryNetwork")
    import(
      "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
    )
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    // Fallback for Safari: prefetch after 2 seconds
    setTimeout(prefetch, 2000)
  }
}
