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
/**
 * Query parameter the service worker opens a new window with on a tap. It holds
 * the notification's id and nothing else: anyone can write a link with it.
 */
export const WEB_PUSH_CLICK_PARAM = "ditto_push"

export interface WebPushTap {
  id: string
  title: string
  body: string
  data: Record<string, unknown>
}

export function isWebPushSupported(): boolean {
  if (typeof window === "undefined" || isNativePlatform()) return false
  if (import.meta.env.MODE === "chrome-extension") return false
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

// `serviceWorker.ready` never settles when no worker activates (a failed first
// install, say), which would leave a registration hanging instead of failing
// into its retry.
const SERVICE_WORKER_READY_TIMEOUT_MS = 10_000

function serviceWorkerReady(): Promise<ServiceWorkerRegistration> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Service worker never became ready")),
      SERVICE_WORKER_READY_TIMEOUT_MS
    )
    navigator.serviceWorker.ready.then(
      (registration) => {
        clearTimeout(timer)
        resolve(registration)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

export async function getWebPushToken(): Promise<string> {
  const { getToken } = await import("firebase/messaging")
  const serviceWorkerRegistration = await serviceWorkerReady()
  return getToken(await messaging(), {
    vapidKey: vapidKey(),
    serviceWorkerRegistration,
  })
}

export async function deleteWebPushToken(): Promise<void> {
  const serviceWorkerRegistration = await serviceWorkerReady()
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

/** An inbox id. No "." or "/": it becomes one segment of an API path. */
const NOTIFICATION_ID = /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/

/**
 * The id in the launch parameter. A worker from before the parameter became an
 * id sends the whole tap as JSON; only its id is read.
 */
function launchNotificationId(raw: string): string | null {
  let id = raw
  if (raw.startsWith("{")) {
    try {
      const tap = parseWebPushTap(JSON.parse(raw))
      id = tap?.id || String(tap?.data.notificationId ?? "")
    } catch {
      return null
    }
  }
  return NOTIFICATION_ID.test(id) ? id : null
}

let launchTap: string | null = null
let launchSurfacePending = false

/**
 * Takes the tap the service worker opened this window with out of the URL, at
 * startup and before the router or sign-in reads it, so a reload never replays
 * it. WebPushLaunchTap opens that notification from the account's inbox once
 * the signed-in shell is up, including after a sign-in this window needed first.
 */
export function captureWebPushLaunchTap(): void {
  const url = new URL(window.location.href)
  const raw = url.searchParams.get(WEB_PUSH_CLICK_PARAM)
  if (raw === null) return
  url.searchParams.delete(WEB_PUSH_CLICK_PARAM)
  window.history.replaceState(window.history.state, "", url)
  launchTap = launchNotificationId(raw)
  launchSurfacePending = launchTap !== null
}

/** The id of the notification that opened this window, handed out once. */
export function takeWebPushLaunchTap(): string | null {
  const tap = launchTap
  launchTap = null
  return tap
}

/**
 * Whether the first screen belongs to the tap that opened this window, asked
 * once by the startup view hydration so it does not open its own over it.
 */
export function takeWebPushLaunchSurface(): boolean {
  const pending = launchSurfacePending
  launchSurfacePending = false
  return pending
}
