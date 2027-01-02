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
const PROBE_MESSAGE = "ditto:web-push-probe"
// How long an open window has to answer a probe. Browsers only let a
// notificationclick focus or open a window for a few seconds, so stay well
// inside that.
const PROBE_TIMEOUT_MS = 400
const CLICK_PARAM = "ditto_push"
const ICON = "/icons/round/android-chrome-192x192.png"

// WebKit (Safari, and every iOS home-screen app) revokes a push subscription
// that receives pushes without showing a notification, so there every push is
// shown even while Ditto is focused. Elsewhere a focused window already shows
// the same alert in-app from its live connection.
const mustShowEveryPush =
  /AppleWebKit/.test(self.navigator.userAgent) &&
  !/Chrome|Chromium|CriOS|Edg|Android/.test(self.navigator.userAgent)

// What to show for a push that carries nothing readable. Only WebKit needs
// it, to keep the subscription; elsewhere such a push is dropped.
const UNREADABLE_PUSH = mustShowEveryPush
  ? { id: "", title: "Ditto", body: "", data: {} }
  : null

// A raw JSON document on a lock screen is unreadable, and Chrome on Android
// flags an origin that shows one as possible spam (observed 2026-11-30 on a
// workflow result push). The backend words every notification before it is
// stored; this is the last guard for anything that still arrives as JSON.
const ANSWER_KEYS = [
  "summary",
  "digest",
  "result",
  "report",
  "answer",
  "text",
  "message",
  "content",
  "body",
  "output",
  "description",
  "title",
]
const MAX_FIELDS = 6
const MAX_DEPTH = 16

// A JSON object, array or string, as text.
function isJsonDocument(text) {
  const trimmed = typeof text === "string" ? text.trim() : ""
  if (!/^[[{"]/.test(trimmed)) return false
  try {
    JSON.parse(trimmed)
    return true
  } catch {
    return false
  }
}

// Text that opens like a JSON object or array, valid or not: `{"…`, `[{…`,
// `{\"…`, `"{\"…`, an unclosed `[1, 2…`. Prose such as "{not json} at all",
// a "[ ] task" checkbox or "[1, 2, 3] tasks still open" does not match.
const JSONISH =
  /^"?(?:[[{]\s*(?:\\?"|[[{]|$)|\[\s*(?:-?\d[\d.eE+-]*|true|false|null)\s*,)/
function isJsonish(text) {
  const trimmed = typeof text === "string" ? text.trim() : ""
  return JSONISH.test(trimmed) && !closesThenProse(trimmed)
}

// Whether a list that opens text closes (ignoring brackets inside strings)
// and words follow, as in `["standup notes"] and links`. A truncated blob
// never closes its opening bracket, so it stays JSON. An object never leads
// prose: `{"failed": 0} done` would still put JSON on the lock screen.
function closesThenProse(text) {
  if (!text.startsWith("[")) return false
  let depth = 0
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === "\\") i++
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
    } else if (c === "[" || c === "{") {
      depth++
    } else if (c === "]" || c === "}") {
      depth--
      // Whitespace, then anything that does not open more JSON.
      if (depth === 0) return /^\s+[^\s{["]/.test(text.slice(i + 1))
    }
  }
  return false
}

function humanizeKey(key) {
  const words = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
  if (words.length === 0) return ""
  const label = words.join(" ")
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function readableValue(value, depth) {
  if (value === null || value === undefined || depth > MAX_DEPTH) return ""
  if (typeof value === "string") {
    const text = value.trim()
    // A string that is itself a JSON document (re-encoded output).
    if (isJsonDocument(text)) {
      return readableValue(JSON.parse(text), depth + 1)
    }
    return isJsonish(text) ? "" : text
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return ""
    if (value.every((item) => typeof item === "string")) {
      return value
        .map((item) => readableValue(item, depth + 1))
        .filter(Boolean)
        .join("; ")
    }
    if (value.length === 1) return readableValue(value[0], depth + 1)
    return `${value.length} items`
  }
  if (typeof value === "object") {
    const keys = Object.keys(value)
    for (const want of ANSWER_KEYS) {
      const key = keys.find((k) => k.toLowerCase() === want)
      if (key && typeof value[key] === "string") {
        const answer = readableValue(value[key], depth + 1)
        if (answer) return answer
      }
    }
    const shown = []
    const quiet = []
    for (const key of keys) {
      const label = humanizeKey(key)
      const field = value[key]
      if (!label || field === null || typeof field === "object") {
        if (label && Array.isArray(field)) {
          ;(field.length ? shown : quiet).push(`${label}: ${field.length}`)
        } else if (label && field && depth === 0) {
          // A nested object says something only through its own answer
          // field, as the backend's readableField does.
          const nestedKeys = Object.keys(field)
          for (const want of ANSWER_KEYS) {
            const nestedKey = nestedKeys.find((k) => k.toLowerCase() === want)
            if (!nestedKey || typeof field[nestedKey] !== "string") continue
            const answer = readableValue(field[nestedKey], depth + 1)
            if (answer) {
              shown.push(
                `${label}: ${answer.replace(/\s+/g, " ").slice(0, 80)}`
              )
              break
            }
          }
        }
        continue
      }
      if (typeof field === "string") {
        const text = readableValue(field, depth + 1).replace(/\s+/g, " ")
        if (text && !isJsonDocument(text) && !isJsonish(text)) {
          shown.push(`${label}: ${text.slice(0, 80)}`)
        }
      } else if (typeof field === "boolean") {
        ;(field ? shown : quiet).push(`${label}: ${field ? "yes" : "no"}`)
      } else {
        ;(field ? shown : quiet).push(`${label}: ${field}`)
      }
    }
    const parts = shown.length ? shown : quiet
    if (parts.length > MAX_FIELDS) {
      const more = parts.length - MAX_FIELDS
      return [...parts.slice(0, MAX_FIELDS), `and ${more} more`].join(" · ")
    }
    return parts.join(" · ")
  }
  return String(value)
}

function readableText(text, fallback) {
  let readable
  if (typeof text !== "string") {
    // A title or body sent as a JSON value rather than text.
    readable = readableValue(text, 0)
  } else {
    const trimmed = text.trim()
    if (trimmed !== "null" && !isJsonDocument(trimmed)) {
      // A fragment of a blob (truncated, say) is not prose either.
      return isJsonish(trimmed) ? fallback : text
    }
    readable = readableValue(JSON.parse(trimmed), 0)
  }
  // Never JSON, however deeply it was nested or re-encoded.
  return readable && !isJsonDocument(readable) && !isJsonish(readable)
    ? readable
    : fallback
}

function parsePush(event) {
  if (!event.data) return UNREADABLE_PUSH
  try {
    const payload = event.data.json()
    const notification = payload.notification || {}
    const data = payload.data || {}
    return {
      id: data.notificationId || notification.tag || "",
      // Pushes about one ongoing thing (a workflow's runs) replace each other.
      tag: data.groupKey || data.notificationId || notification.tag || "",
      title: readableText(notification.title || data.title || "Ditto", "Ditto"),
      body: readableText(
        notification.body || data.body || "",
        "Open Ditto to see the details."
      ),
      data,
    }
  } catch {
    return UNREADABLE_PUSH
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
        tag: push.tag || undefined,
        // A replacement is a new result, so it alerts like the first one did.
        renotify: !!push.data.groupKey,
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

// Asks an open window whether it can route a tap. Ditto windows answer with
// whether they run as the installed app; anything else (an old deploy, a page
// still booting) stays silent and is skipped.
function probe(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => {
      channel.port1.close()
      resolve(null)
    }, PROBE_TIMEOUT_MS)
    channel.port1.onmessage = (event) => {
      clearTimeout(timer)
      channel.port1.close()
      resolve({ client, installed: event.data?.installed === true })
    }
    try {
      client.postMessage({ type: PROBE_MESSAGE }, [channel.port2])
    } catch {
      clearTimeout(timer)
      resolve(null)
    }
  })
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const tap = event.notification.data || {}
  event.waitUntil(
    (async () => {
      const windows = (
        await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        })
      ).filter(
        (candidate) => new URL(candidate.url).origin === self.location.origin
      )
      const answered = (await Promise.all(windows.map(probe))).filter(Boolean)
      // The installed app first: the alert belongs to it. Otherwise any Ditto
      // window that can route the tap, preferring the one in front.
      const target =
        answered.find((window) => window.installed) ??
        answered.find((window) => window.client.focused) ??
        answered[0]
      if (target) {
        try {
          await target.client.focus()
        } catch {
          // Focus is best effort; the window still routes the tap.
        }
        target.client.postMessage({ type: CLICK_MESSAGE, tap })
        return
      }
      // No window can route it in place: open the app with the notification's
      // id in the URL. The page reads the rest from the account's inbox once it
      // has signed in, so a link cannot make up a notification.
      const url = new URL("/", self.location.origin)
      if (tap.id) url.searchParams.set(CLICK_PARAM, tap.id)
      await self.clients.openWindow(url.href)
    })()
  )
})
