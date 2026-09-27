import { FirebaseMessaging } from "@capacitor-firebase/messaging"
import { createSignal } from "solid-js"
import { isNativePlatform } from "@/lib/platform"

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
    setNativeNotificationPermission("unavailable")
    return "unavailable"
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
  if (!isNativePlatform()) return "unavailable"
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
