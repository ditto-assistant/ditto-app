import { FirebaseMessaging } from "@capacitor-firebase/messaging"
import { createSignal } from "solid-js"
import { isNativePlatform } from "@/lib/platform"
import { isWebPushSupported } from "@/lib/webPush"

/**
 * Device notification permission for this install: the native app's OS
 * permission, or the browser's Notification permission in an installed web app
 * that supports push. Everywhere else it is "unavailable".
 */
export type NativeNotificationPermission =
  | "unavailable"
  | "prompt"
  | "granted"
  | "denied"
const [nativeNotificationPermission, setNativeNotificationPermission] =
  createSignal<NativeNotificationPermission>("unavailable")
function normalizePermission(permission: string): NativeNotificationPermission {
  if (permission === "granted") return "granted"
  if (permission === "denied") return "denied"
  return "prompt"
}

export async function refreshNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  if (!isNativePlatform()) {
    const permission = isWebPushSupported()
      ? normalizePermission(Notification.permission)
      : "unavailable"
    setNativeNotificationPermission(permission)
    return permission
  }

  try {
    const permission = normalizePermission(
      (await FirebaseMessaging.checkPermissions()).receive
    )
    setNativeNotificationPermission(permission)
    return permission
  } catch (error) {
    console.warn("[notifications] Unable to check native permission", error)
    setNativeNotificationPermission("unavailable")
    return "unavailable"
  }
}

export async function requestNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  if (!isNativePlatform()) {
    if (!isWebPushSupported()) return "unavailable"
    try {
      // Must run inside the user's tap: iOS rejects a request without one.
      const permission = normalizePermission(
        await Notification.requestPermission()
      )
      setNativeNotificationPermission(permission)
      return permission
    } catch (error) {
      console.warn("[notifications] Unable to request web permission", error)
      return refreshNativeNotificationPermission()
    }
  }
  try {
    const permission = normalizePermission(
      (await FirebaseMessaging.requestPermissions()).receive
    )
    setNativeNotificationPermission(permission)
    return permission
  } catch (error) {
    console.warn("[notifications] Unable to request native permission", error)
    return refreshNativeNotificationPermission()
  }
}

export { nativeNotificationPermission }
