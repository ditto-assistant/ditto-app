import { getPlatformInfo, isNativePlatform } from "@/lib/platform"

/**
 * Web push for the installed web app (PWA).
 *
 * The native apps get an FCM token from Capacitor; an installed PWA gets one
 * from the Firebase JS SDK, bound to the app's own Workbox service worker. The
 * worker's `push` and `notificationclick` handlers live in `public/push-sw.js`
 * (imported into the generated worker by vite.config.ts), so Firebase's own
 * `firebase-messaging-sw.js` is never registered.
 *
 * Only an installed app opts in. iOS offers push to home-screen apps only, and
 * keeping browser tabs out avoids a second set of alerts for someone who has
 * Ditto open in a tab as well as installed.
 */

/** Message the service worker posts to an open window when an alert is tapped. */
export const WEB_PUSH_CLICK_MESSAGE = "ditto:web-push-click"
/**
 * Message the service worker sends to find a window that can route a tap.
 * Every Ditto web page answers on the transferred port with `{ installed }`.
 */
export const WEB_PUSH_PROBE_MESSAGE = "ditto:web-push-probe"
/** Query parameter the service worker opens a new window with on a tap. */
export const WEB_PUSH_CLICK_PARAM = "ditto_push"

export interface WebPushTap {
  id: string
  title: string
  body: string
  data: Record<string, unknown>
}

export function isWebPushSupported(): boolean {
  if (typeof window === "undefined" || isNativePlatform()) return false
  if (import.meta.env.VITE_SIMULATOR === "true") return false
  return (
    getPlatformInfo().isPWA &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  )
}

// Firebase's default VAPID key is used when none is configured. A project key
// (Firebase console → Cloud Messaging → Web Push certificates) can be supplied
// per environment without a code change.
function vapidKey(): string | undefined {
  const key = import.meta.env.VITE_FIREBASE_VAPID_KEY
  return typeof key === "string" && key.trim() ? key.trim() : undefined
}

async function messaging() {
  const [{ getMessaging, isSupported }, { getActiveAuth }] = await Promise.all([
    import("firebase/messaging"),
    // Lazy so the permission helpers stay importable without booting Firebase.
    import("@/lib/firebase"),
  ])
  if (!(await isSupported())) throw new Error("Firebase messaging unsupported")
  return getMessaging(getActiveAuth().app)
}

export async function getWebPushToken(): Promise<string> {
  const { getToken } = await import("firebase/messaging")
  const serviceWorkerRegistration = await navigator.serviceWorker.ready
  return getToken(await messaging(), {
    vapidKey: vapidKey(),
    serviceWorkerRegistration,
  })
}

export async function deleteWebPushToken(): Promise<void> {
  const serviceWorkerRegistration = await navigator.serviceWorker.ready
  // Nothing to delete when this install never subscribed.
  if (!(await serviceWorkerRegistration.pushManager.getSubscription())) return
  const { deleteToken, getToken } = await import("firebase/messaging")
  const instance = await messaging()
  // Firebase only learns which worker holds the subscription from getToken;
  // without it deleteToken registers its own /firebase-messaging-sw.js, which
  // this app does not serve. For an existing token this returns the cached one.
  await getToken(instance, { vapidKey: vapidKey(), serviceWorkerRegistration })
  await deleteToken(instance)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function parseWebPushTap(value: unknown): WebPushTap | null {
  if (!isRecord(value)) return null
  const text = (key: string) =>
    typeof value[key] === "string" ? (value[key] as string) : ""
  return {
    id: text("id"),
    title: text("title"),
    body: text("body"),
    data: isRecord(value.data) ? value.data : {},
  }
}

/**
 * Reads (and removes) a tap the service worker handed to a freshly opened
 * window, so a reload or shared link never replays it.
 */
export function takeWebPushTapFromLocation(): WebPushTap | null {
  const url = new URL(window.location.href)
  const raw = url.searchParams.get(WEB_PUSH_CLICK_PARAM)
  if (raw === null) return null
  url.searchParams.delete(WEB_PUSH_CLICK_PARAM)
  window.history.replaceState(window.history.state, "", url)
  try {
    return parseWebPushTap(JSON.parse(raw))
  } catch {
    return null
  }
}
