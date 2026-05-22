/**
 * Analytics utility module — forwards custom events to Datadog Product
 * Analytics via the Browser RUM SDK.
 *
 * Environments:
 * - production: tagged `env: production`
 * - staging: tagged `env: staging`
 * - development / test: no-op (SDK is not initialized)
 *
 * Configuration: the Datadog Application ID and Client Token are public
 * (designed to ship in the browser bundle) but injected via Vite env vars so
 * each deploy environment can point at its own RUM application:
 *   VITE_DATADOG_APPLICATION_ID
 *   VITE_DATADOG_CLIENT_TOKEN
 * If either is missing the SDK stays uninitialized and `track()` becomes a
 * no-op — handy for branch previews that should not pollute production data.
 */

import { datadogRum } from "@datadog/browser-rum"

type TrackProps = Record<string, string | number | boolean>

const getAnalyticsEnv = (): "production" | "staging" | null => {
  switch (import.meta.env.MODE) {
    case "production":
      return "production"
    case "staging":
      return "staging"
    default:
      return null
  }
}

let initialized = false

const initDatadog = () => {
  if (initialized) return
  const env = getAnalyticsEnv()
  if (!env) return

  const applicationId = import.meta.env.VITE_DATADOG_APPLICATION_ID
  const clientToken = import.meta.env.VITE_DATADOG_CLIENT_TOKEN
  if (!applicationId || !clientToken) return

  datadogRum.init({
    applicationId,
    clientToken,
    site: "us5.datadoghq.com",
    service: "ditto-web",
    env,
    sessionSampleRate: 100,
    sessionReplaySampleRate: 0,
    trackUserInteractions: true,
    trackResources: true,
    trackLongTasks: true,
    defaultPrivacyLevel: "mask-user-input",
  })

  initialized = true
}

if (typeof window !== "undefined") {
  initDatadog()
}

/**
 * Track a custom event with optional properties.
 * No-op when the SDK has not been initialized (dev, test, or missing creds).
 */
export const track = (eventName: string, props?: TrackProps) => {
  if (!initialized) return
  datadogRum.addAction(eventName, props)
}
