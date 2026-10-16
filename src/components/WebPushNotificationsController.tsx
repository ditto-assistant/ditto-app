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
  takeWebPushLaunchTap,
  WEB_PUSH_CLICK_MESSAGE,
  WEB_PUSH_PROBE_MESSAGE,
} from "@/lib/webPush"
import { isNativePlatform } from "@/lib/platform"

// Automatic retries after a failed registration; coming back online or to the
// foreground retries again after these run out.
const REGISTRATION_RETRY_DELAYS_MS = [5_000, 30_000, 120_000]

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
  let registering = false
  let failedAttempts = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  // The previous account's token deletion. Shared across sign-ins so that an
  // account signing in before it settles cannot register the doomed token.
  let pendingReset: Promise<void> = Promise.resolve()
  // The device request last sent. Invalidating its response cannot recall it,
  // so a reset waits for it rather than letting it land after the next one.
  let deviceRequest: Promise<void> = Promise.resolve()
  let disposed = false

  const cancelRetry = (): void => {
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  const forgetRegistration = (): void => {
    // Ignore any registration response that is already in flight.
    registrationVersion += 1
    registering = false
    registeredUID = ""
    registeredToken = ""
    failedAttempts = 0
    cancelRetry()
  }

  // Retries for the signed-in account unless it is registered or in flight.
  const retryRegistration = (): void => {
    const uid = auth.user()?.uid
    if (
      disposed ||
      !uid ||
      nativeNotificationPermission() !== "granted" ||
      registering ||
      registeredUID === uid
    )
      return
    void register(uid)
  }

  const register = async (uid: string): Promise<void> => {
    const version = ++registrationVersion
    registering = true
    cancelRetry()
    try {
      await pendingReset
      if (registrationVersion !== version) return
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
      const request = registerNativeNotificationDevice(getDeviceID(), {
        token,
        platform: "web",
        appVersion: APP_VERSION,
      })
      deviceRequest = request.then(
        () => undefined,
        () => undefined
      )
      await request
      if (registrationVersion !== version || auth.user()?.uid !== uid) return
      registeredUID = uid
      registeredToken = token
      failedAttempts = 0
    } catch (error) {
      if (registrationVersion !== version) return
      console.warn("[notifications] Unable to register web push token", error)
      const delay = REGISTRATION_RETRY_DELAYS_MS[failedAttempts++]
      if (delay !== undefined && !disposed) {
        retryTimer = setTimeout(retryRegistration, delay)
      }
    } finally {
      if (registrationVersion === version) registering = false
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

  // Permission can change in browser or OS settings while the app is open,
  // and a registration that failed offline or on an API error gets another go.
  const onVisibilityChange = (): void => {
    if (document.visibilityState !== "visible") return
    void refreshNativeNotificationPermission()
    void refreshNotificationInbox()
    retryRegistration()
  }

  onMount(() => {
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage)
    if (installed) {
      document.addEventListener("visibilitychange", onVisibilityChange)
      window.addEventListener("online", retryRegistration)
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
            // A new account must never inherit the previous account's token;
            // register() waits for this deletion, which waits for any device
            // request the previous account still has in flight.
            const inFlight = deviceRequest
            pendingReset = pendingReset
              .then(() => inFlight)
              .then(() => deleteWebPushToken())
              .catch(() => undefined)
            if (uid && permission === "granted") void register(uid)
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
    cancelRetry()
    navigator.serviceWorker.removeEventListener(
      "message",
      onServiceWorkerMessage
    )
    document.removeEventListener("visibilitychange", onVisibilityChange)
    window.removeEventListener("online", retryRegistration)
  })

  return null
}

/**
 * Routes the tap that opened this window (the worker's `?ditto_push=` URL,
 * captured at startup). Mounted after ViewUrlSync inside the signed-in shell,
 * which leaves the first screen to it.
 */
export function WebPushLaunchTap() {
  const { handleNotificationTap } = useNotificationTapRouter()
  onMount(() => {
    const tap = takeWebPushLaunchTap()
    if (tap) handleNotificationTap(tap)
  })
  return null
}
