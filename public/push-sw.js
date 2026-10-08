/* Push and notification-click handlers for the installed web app (PWA).
 *
 * Imported into the Workbox-generated service worker via `importScripts`
 * (see vite.config.ts). Firebase Cloud Messaging delivers the same message the
 * native apps receive; its push payload is JSON shaped like
 *   { notification: { title, body, tag? }, data: { notificationId, href, ... } }
 * Firebase's own messaging worker is deliberately not used, so this file is
 * what turns that payload into a system notification.
 */

const CLICK_MESSAGE = "ditto:web-push-click"
const CLICK_PARAM = "ditto_push"
const ICON = "/icons/round/android-chrome-192x192.png"

// WebKit (Safari, and every iOS home-screen app) revokes a push subscription
// that receives pushes without showing a notification, so there every push is
// shown even while Ditto is focused. Elsewhere a focused window already shows
// the same alert in-app from its live connection.
const mustShowEveryPush =
  /AppleWebKit/.test(self.navigator.userAgent) &&
  !/Chrome|Chromium|CriOS|Edg|Android/.test(self.navigator.userAgent)

function parsePush(event) {
  if (!event.data) return null
  try {
    const payload = event.data.json()
    const notification = payload.notification || {}
    const data = payload.data || {}
    return {
      id: data.notificationId || notification.tag || "",
      title: notification.title || data.title || "Ditto",
      body: notification.body || data.body || "",
      data,
    }
  } catch {
    return null
  }
}

async function hasFocusedWindow() {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  })
  return windows.some(
    (client) => client.focused && client.visibilityState === "visible"
  )
}

async function updateBadge(data) {
  if (!("setAppBadge" in self.navigator)) return
  const count = Number.parseInt(data.unreadCount || "", 10)
  if (!Number.isFinite(count)) return
  try {
    if (count > 0) await self.navigator.setAppBadge(count)
    else await self.navigator.clearAppBadge()
  } catch {
    // Badging is best effort.
  }
}

self.addEventListener("push", (event) => {
  const push = parsePush(event)
  if (!push) return
  event.waitUntil(
    (async () => {
      await updateBadge(push.data)
      if (!mustShowEveryPush && (await hasFocusedWindow())) return
      await self.registration.showNotification(push.title, {
        body: push.body,
        icon: ICON,
        badge: ICON,
        // The inbox id replaces an earlier alert for the same item.
        tag: push.id || undefined,
        data: {
          id: push.id,
          title: push.title,
          body: push.body,
          data: push.data,
        },
      })
    })()
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const tap = event.notification.data || {}
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      })
      const client = windows.find(
        (candidate) => new URL(candidate.url).origin === self.location.origin
      )
      if (client) {
        await client.focus()
        client.postMessage({ type: CLICK_MESSAGE, tap })
        return
      }
      // No window to route in place: open the app with the tap in the URL so
      // the page can route once it has signed in.
      const url = new URL("/", self.location.origin)
      url.searchParams.set(CLICK_PARAM, JSON.stringify(tap))
      await self.clients.openWindow(url.href)
    })()
  )
})
