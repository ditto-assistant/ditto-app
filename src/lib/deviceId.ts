const DEVICE_ID_KEY = "ditto_device_id"
export const MUTED_PUSH_CATEGORIES_KEY = "ditto_muted_push_categories"

// Simple device ID generator using timestamp and random number
function generateDeviceID(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 15)}`
}

export function clearStorage(): void {
  const deviceID = getDeviceID()
  const mutedAlerts = localStorage.getItem(MUTED_PUSH_CATEGORIES_KEY)
  localStorage.clear()
  localStorage.setItem(DEVICE_ID_KEY, deviceID)
  // Alerts are switched off per device, like the device ID itself.
  if (mutedAlerts) localStorage.setItem(MUTED_PUSH_CATEGORIES_KEY, mutedAlerts)
}

export function getDeviceID(): string {
  let deviceID = localStorage.getItem(DEVICE_ID_KEY)

  if (!deviceID) {
    deviceID = generateDeviceID()
    localStorage.setItem(DEVICE_ID_KEY, deviceID)
  }

  return deviceID
}

// Re-exported for existing consumers; resolves the release-tag version in
// production builds and falls back to package.json elsewhere.
export { APP_VERSION } from "./appVersion"
