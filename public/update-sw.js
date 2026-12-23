/* Lets an update take over without waiting for this worker's network fetches.
 *
 * Imported into the Workbox-generated service worker via `importScripts`
 * (see vite.config.ts), ahead of Workbox's own routes.
 *
 * Chromium activates a skip-waiting worker only once the OUTGOING worker has
 * finished every request it is answering, in every window. One slow image
 * therefore held a requested update until the page gave up with "Update
 * didn't finish". When the user presses Update, the page sends this (outgoing)
 * worker ABANDON_MESSAGE and every image fetch it still has open is aborted:
 * the page that asked reloads, and other windows retry their broken images
 * once the new worker controls them (src/lib/updateService.ts). Losing a
 * half-loaded image is cheaper than holding the update. Only images: they are
 * what is slow in practice and what the page knows how to retry, whereas a
 * dropped locale dictionary or release note in another window would just fail.
 * If the attempt fails, the page sends RESUME_MESSAGE: fetching goes back to
 * normal at once, and every window is told (RETRY_IMAGES_MESSAGE) to ask again
 * for the images this worker dropped, since no worker change will prompt it.
 */

const ABANDON_MESSAGE = "DITTO_ABANDON_FETCHES"
const RESUME_MESSAGE = "DITTO_RESUME_FETCHES"
const RETRY_IMAGES_MESSAGE = "DITTO_RETRY_IMAGES"
// How long a fetch stays abortable after its headers arrive. Headers are not
// the end of a request: a CacheFirst route keeps the fetch event open while
// the body streams into the cache, and nothing short of wrapping the Response
// (which loses the opaque and redirect metadata Workbox relies on) says when
// that body ends. Aborting a finished fetch does nothing, so keep it well past
// any real image body. A fetch still waiting for headers is never dropped.
const BODY_LIMIT_MS = 10 * 60_000
// After an abandon, new image fetches are refused for this long too: until the new
// worker activates, this one still answers every window, and a request it
// started now would hold the update up again. Matches the page's whole update
// attempt (ACTIVATION_TIMEOUT_MS in src/lib/updateService.ts), and bounded so a
// worker whose replacement never activates goes back to serving normally even
// if the page never sends RESUME_MESSAGE.
const ABANDON_WINDOW_MS = 30_000
// Controller -> { release, answeredAt }; answeredAt is set when headers arrive.
const pending = new Map()
const nativeFetch = self.fetch.bind(self)
// Window id -> when its abandon lapses. Per window, because every window shares
// this worker: one window's failed attempt must not let images through while
// another window is still waiting for the new worker to take over.
const abandoning = new Map()

const refusing = () => {
  const now = Date.now()
  for (const [id, until] of abandoning) if (until <= now) abandoning.delete(id)
  return abandoning.size > 0
}

const updating = () => new DOMException("Ditto is updating", "AbortError")

self.fetch = (input, init) => {
  const request = input instanceof Request ? input : undefined
  const method = (init && init.method) || (request && request.method) || "GET"
  // Workbox generateSW rejects networkTimeoutSeconds on NetworkOnly.
  // Reject stalled document reads so its PrecacheFallbackPlugin runs.
  // Do not re-wrap a navigation request or time out writes and API calls.
  if (request?.mode === "navigate" && method === "GET") {
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Navigation timed out")), 10000)
    })
    return Promise.race([nativeFetch(input, init), deadline]).finally(() =>
      clearTimeout(timer)
    )
  }
  // Only image GETs are tracked. Anything else passes through untouched,
  // including navigations, which cannot be re-wrapped with a RequestInit.
  if (!request || request.destination !== "image" || method !== "GET") {
    return nativeFetch(input, init)
  }
  if (refusing()) return Promise.reject(updating())
  const controller = new AbortController()
  const upstream = (init && init.signal) || (request && request.signal)
  const forward = () => controller.abort(upstream.reason)
  if (upstream) {
    if (upstream.aborted) forward()
    else upstream.addEventListener("abort", forward, { once: true })
  }
  const release = () => {
    pending.delete(controller)
    if (upstream) upstream.removeEventListener("abort", forward)
  }
  const now = Date.now()
  for (const entry of pending.values()) {
    if (entry.answeredAt && now - entry.answeredAt > BODY_LIMIT_MS)
      entry.release()
  }
  const entry = { release, answeredAt: 0 }
  pending.set(controller, entry)
  let response
  try {
    response = nativeFetch(input, { ...init, signal: controller.signal })
  } catch (error) {
    release()
    throw error
  }
  // A response that arrived stays tracked (see BODY_LIMIT_MS): the same
  // signal aborts a body still streaming into the cache.
  return response.then(
    (value) => {
      entry.answeredAt = Date.now()
      return value
    },
    (error) => {
      release()
      throw error
    }
  )
}

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type
  const id = (event.source && event.source.id) || ""
  if (type === RESUME_MESSAGE) {
    abandoning.delete(id)
    // Retrying while another window's attempt still refuses images would only
    // fail again; that window's own takeover or resume prompts the retry.
    if (refusing()) return
    event.waitUntil?.(
      self.clients
        .matchAll({ type: "window" })
        .then((windows) => {
          for (const client of windows)
            client.postMessage({ type: RETRY_IMAGES_MESSAGE })
        })
        .catch(() => undefined)
    )
    return
  }
  if (type !== ABANDON_MESSAGE) return
  abandoning.set(id, Date.now() + ABANDON_WINDOW_MS)
  for (const [controller, entry] of [...pending]) {
    controller.abort(updating())
    entry.release()
  }
})

// Older cache-first workers can pin every new tab to an obsolete build.
// Cross this boundary once, without navigating any existing window. Only
// record the migration on activation, never during a possibly failed install.
const migrationMarker = () => "ditto-online-v1:" + self.registration.scope
self.addEventListener("install", (event) => {
  if (!self.registration.active) return
  event.waitUntil(
    caches.has(migrationMarker()).then((migrated) => {
      if (!migrated) return self.skipWaiting()
    })
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Leave old lazy chunks available for one release after migration.
      if (await caches.has(migrationMarker())) {
        await caches.delete("workbox-precache-v2-" + self.registration.scope)
      } else {
        await caches.open(migrationMarker())
      }
    })()
  )
})
