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
const pending = new Set()
const nativeFetch = self.fetch.bind(self)

self.fetch = (input, init) => {
  const request = input instanceof Request ? input : undefined
  const method = (init && init.method) || (request && request.method) || "GET"
  // A navigation request cannot be re-wrapped with a RequestInit (it throws),
  // and a request with a body could not be replayed; neither is what holds an
  // update up. Pass them through untouched.
  if ((request && request.mode === "navigate") || method !== "GET") {
    return nativeFetch(input, init)
  }
  const controller = new AbortController()
  const upstream = (init && init.signal) || (request && request.signal)
  if (upstream) {
    if (upstream.aborted) controller.abort(upstream.reason)
    else
      upstream.addEventListener(
        "abort",
        () => controller.abort(upstream.reason),
        {
          once: true,
        }
      )
  }
  pending.add(controller)
  let response
  try {
    response = nativeFetch(input, { ...init, signal: controller.signal })
  } catch (error) {
    pending.delete(controller)
    throw error
  }
  const release = () => pending.delete(controller)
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
  for (const controller of pending) {
    controller.abort(new DOMException("Ditto is updating", "AbortError"))
  }
  pending.clear()
})
