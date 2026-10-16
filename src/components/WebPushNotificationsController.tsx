import { createEffect, on, onCleanup, onMount } from "solid-js"
import { registerNativeNotificationDevice } from "@/api/nativeNotifications"
import { useAuth } from "@/hooks/useAuth"
import { refreshNotificationInbox } from "@/hooks/useNotificationInbox"
import { useNotificationTapRouter } from "@/hooks/useNotificationTapRouter"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import {
  deleteWebPushToken,
  getWebPushToken,
  isWebPushSupported,
  parseWebPushTap,
  takeWebPushTapFromLocation,
  WEB_PUSH_CLICK_MESSAGE,
  WEB_PUSH_PROBE_MESSAGE,
} from "@/lib/webPush"
import { isNativePlatform } from "@/lib/platform"

/**
 * Background notifications for the installed web app (PWA): the web
 * counterpart of NativeNotificationsController. The installed app registers
 * its FCM web token with the same device endpoint the native apps use.
 *
 * Every Ditto web page, installed or a browser tab, routes alerts tapped in
 * the service worker (public/push-sw.js): the worker may hand a tap to
 * whichever window is open, or open a window with it in the URL, which
 * WebPushLaunchTap routes once the signed-in shell is up.
 */
export default function WebPushNotificationsController() {
  if (isNativePlatform() || !("serviceWorker" in navigator)) return null
  // Installed-ness and browser support cannot change during a page's lifetime.
  const installed = isWebPushSupported()

  const auth = useAuth()
  const { handleNotificationTap } = useNotificationTapRouter()
  let registeredToken = ""
  let registeredUID = ""
  let registrationVersion = 0
  let disposed = false

  const forgetRegistration = (): void => {
    // Ignore any registration response that is already in flight.
    registrationVersion += 1
    registeredUID = ""
    registeredToken = ""
  }

  const register = async (uid: string): Promise<void> => {
    const version = ++registrationVersion
    try {
      const token = await getWebPushToken()
      if (
        disposed ||
        !token ||
        registrationVersion !== version ||
        auth.user()?.uid !== uid ||
        nativeNotificationPermission() !== "granted"
      )
        return
      if (registeredUID === uid && registeredToken === token) return
      await registerNativeNotificationDevice(getDeviceID(), {
        token,
        platform: "web",
        appVersion: APP_VERSION,
      })
      if (registrationVersion !== version || auth.user()?.uid !== uid) return
      registeredUID = uid
      registeredToken = token
    } catch (error) {
      if (registrationVersion !== version) return
      console.warn("[notifications] Unable to register web push token", error)
    }
  }

  const onServiceWorkerMessage = (event: MessageEvent): void => {
    const message = event.data as { type?: unknown; tap?: unknown } | null
    if (message?.type === WEB_PUSH_PROBE_MESSAGE) {
      // The worker prefers the installed app's window when several are open.
      event.ports[0]?.postMessage({ installed })
      return
    }
    if (message?.type !== WEB_PUSH_CLICK_MESSAGE) return
    const tap = parseWebPushTap(message.tap)
    if (tap) handleNotificationTap(tap)
  }

  // Permission can change in browser or OS settings while the app is open.
  const onVisibilityChange = (): void => {
    if (document.visibilityState !== "visible") return
    void refreshNativeNotificationPermission()
    void refreshNotificationInbox()
  }

  onMount(() => {
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage)
    if (installed) {
      document.addEventListener("visibilitychange", onVisibilityChange)
      void refreshNativeNotificationPermission()
    }
  })

  // Only the installed app holds a push subscription; a tab just routes taps.
  if (installed) {
    createEffect(
      on(
        () => [auth.user()?.uid ?? "", nativeNotificationPermission()] as const,
        ([uid, permission], previous) => {
          // Auth restoring on launch goes from no user to the user; only a
          // previously signed-in account changing is an identity change.
          const identityChanged = Boolean(
            previous && previous[0] !== "" && previous[0] !== uid
          )
          if (identityChanged) {
            forgetRegistration()
            // A new account must never inherit the previous account's token.
            const reset = deleteWebPushToken().catch(() => undefined)
            if (uid && permission === "granted") {
              void reset.then(() => register(uid))
            }
            return
          }
          // Signing out is an identity change above; an empty uid otherwise is
          // only auth still restoring, which must not churn the token.
          if (!uid) return
          if (permission !== "granted") {
            forgetRegistration()
            return
          }
          void register(uid)
        }
      )
    )
  }

  onCleanup(() => {
    disposed = true
    navigator.serviceWorker.removeEventListener(
      "message",
      onServiceWorkerMessage
    )
    document.removeEventListener("visibilitychange", onVisibilityChange)
  })

  return null
}

/**
 * Routes the tap that opened this window (the worker's `?ditto_push=` URL).
 * Mounted after ViewUrlSync inside the signed-in shell: routing any earlier
 * lets the startup path hydration put the app back on its launch surface.
 */
export function WebPushLaunchTap() {
  const { handleNotificationTap } = useNotificationTapRouter()
  onMount(() => {
    const tap = takeWebPushTapFromLocation()
    if (tap) handleNotificationTap(tap)
  })
  return null
}
