// Chrome extension builds never run inside a native Capacitor shell
// (`Capacitor.isNativePlatform()` is always false). Aliasing the plugin here
// keeps `@capacitor-firebase/messaging`'s web fallback out of the extension ZIP.
const unsupported = () =>
  Promise.reject(
    new Error(
      "Native Capacitor FirebaseMessaging is unavailable in the Chrome extension."
    )
  )

export const Importance = {
  Min: 1,
  Low: 2,
  Default: 3,
  High: 4,
  Max: 5,
} as const

export const Visibility = {
  Secret: -1,
  Private: 0,
  Public: 1,
} as const

export const FirebaseMessaging = {
  checkPermissions: () => Promise.resolve({ receive: "denied" as const }),
  requestPermissions: () => Promise.resolve({ receive: "denied" as const }),
  isSupported: () => Promise.resolve({ isSupported: false }),
  getToken: unsupported,
  deleteToken: () => Promise.resolve(),
  addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
  removeAllListeners: () => Promise.resolve(),
  createChannel: () => Promise.resolve(),
  getDeliveredNotifications: () => Promise.resolve({ notifications: [] }),
  removeDeliveredNotifications: () => Promise.resolve(),
  removeAllDeliveredNotifications: () => Promise.resolve(),
}
