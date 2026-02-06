/**
 * Analytics utility module for Plausible privacy-first analytics.
 * Automatically injects the Plausible script based on build environment.
 *
 * Domain Configuration:
 * - Production: assistant.heyditto.ai
 * - Staging: staging-assistant.heyditto.ai
 * - Development: Disabled (no tracking)
 *
 * Script: script.pageview-props.js — does NOT include scroll-depth extension.
 * Scroll tracking is intentionally excluded.
 */

type PlausibleArgs = [
  string,
  { props?: Record<string, string | number | boolean> }?,
]

interface PlausibleFunction {
  (
    eventName: string,
    options?: { props?: Record<string, string | number | boolean> }
  ): void
  q?: PlausibleArgs[]
}

declare global {
  interface Window {
    plausible?: PlausibleFunction
  }
}

const getAnalyticsDomain = (): string | null => {
  const mode = import.meta.env.MODE
  switch (mode) {
    case "production":
      return "assistant.heyditto.ai"
    case "staging":
      return "staging-assistant.heyditto.ai"
    default:
      return null // No tracking in development
  }
}

export const ANALYTICS_DOMAIN = getAnalyticsDomain()

/**
 * Initialize Plausible queue and inject script.
 * Only runs in production/staging environments.
 *
 * The queue pattern ensures events fired before the script loads
 * are captured and processed once Plausible initializes.
 */
const initPlausible = () => {
  const domain = getAnalyticsDomain()
  if (!domain) return // Skip in development

  // Set up queue function - Plausible will process queued events on load
  window.plausible =
    window.plausible ||
    function (...args: PlausibleArgs) {
      ;(window.plausible!.q = window.plausible!.q || []).push(args)
    }

  const script = document.createElement("script")
  script.defer = true
  script.dataset.domain = domain
  script.src = "https://plausible.io/js/script.pageview-props.js"
  document.head.appendChild(script)
}

// Auto-inject on module load
if (typeof window !== "undefined") {
  initPlausible()
}

/**
 * Track a custom event with optional properties.
 * Events are queued if called before Plausible loads.
 * No-op in development.
 */
export const track = (
  eventName: string,
  props?: Record<string, string | number | boolean>
) => {
  if (ANALYTICS_DOMAIN && typeof window !== "undefined" && window.plausible) {
    window.plausible(eventName, { props })
  }
}
