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
const BODY_GRACE_MS = 60_000
// After an abandon, new fetches are refused for this long too: until the new
// worker activates, this one still answers every window, and a request it
// started now would hold the update up again. Bounded, so a worker whose
// replacement never activates goes back to serving normally.
const ABANDON_WINDOW_MS = 10_000
const pending = new Set()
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
  pending.add(controller)
  let response
  try {
    response = nativeFetch(input, { ...init, signal: controller.signal })
  } catch (error) {
    release()
    throw error
  }
  // Headers arriving is not the end of the request: a CacheFirst route keeps
  // the fetch event open while the body streams into the cache, and the same
  // signal aborts that body. Aborting a fetch that has finished does nothing,
  // so hold the controller a while longer instead of wrapping the Response
  // (which would lose opaque and redirect metadata Workbox relies on).
  return response.then(
    (value) => {
      setTimeout(release, BODY_GRACE_MS)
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
  for (const controller of pending) controller.abort(updating())
  pending.clear()
})
