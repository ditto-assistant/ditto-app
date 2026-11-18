/* Lets an update take over without waiting for this worker's network fetches.
 *
 * Imported into the Workbox-generated service worker via `importScripts`
 * (see vite.config.ts), ahead of Workbox's own routes.
 *
 * Chromium activates a skip-waiting worker only once the OUTGOING worker has
 * finished every request it is answering, in every window. One slow image
 * therefore held a requested update until the page gave up with "Update
 * didn't finish". When the user presses Update, the page sends this (outgoing)
 * worker ABANDON_MESSAGE and every fetch it still has open is aborted: the
 * page that asked reloads, and other windows retry their broken images once the
 * new worker controls them (src/lib/updateService.ts). Losing a half-loaded
 * image is cheaper than holding the update.
 */

const ABANDON_MESSAGE = "DITTO_ABANDON_FETCHES"
// How long a fetch stays abortable after its headers arrive. Headers are not
// the end of a request: a CacheFirst route keeps the fetch event open while
// the body streams into the cache, and nothing short of wrapping the Response
// (which loses the opaque and redirect metadata Workbox relies on) says when
// that body ends. Aborting a finished fetch does nothing, so keep it well past
// any real image body. A fetch still waiting for headers is never dropped.
const BODY_LIMIT_MS = 10 * 60_000
// After an abandon, new fetches are refused for this long too: until the new
// worker activates, this one still answers every window, and a request it
// started now would hold the update up again. Matches the page's whole update
// attempt (ACTIVATION_TIMEOUT_MS in src/lib/updateService.ts), and bounded so a
// worker whose replacement never activates goes back to serving normally.
const ABANDON_WINDOW_MS = 30_000
// Controller -> { release, answeredAt }; answeredAt is set when headers arrive.
const pending = new Map()
const nativeFetch = self.fetch.bind(self)
let abandonUntil = 0

const updating = () => new DOMException("Ditto is updating", "AbortError")

self.fetch = (input, init) => {
  const request = input instanceof Request ? input : undefined
  const method = (init && init.method) || (request && request.method) || "GET"
  // A navigation request cannot be re-wrapped with a RequestInit (it throws),
  // and a request with a body could not be replayed; neither is what holds an
  // update up. Pass them through untouched.
  if ((request && request.mode === "navigate") || method !== "GET") {
    return nativeFetch(input, init)
  }
  if (Date.now() < abandonUntil) return Promise.reject(updating())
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
  if (!event.data || event.data.type !== ABANDON_MESSAGE) return
  abandonUntil = Date.now() + ABANDON_WINDOW_MS
  for (const [controller, entry] of [...pending]) {
    controller.abort(updating())
    entry.release()
  }
})
