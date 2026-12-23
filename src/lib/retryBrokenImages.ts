/**
 * Re-requests images whose load was cut off by an update.
 *
 * Pressing Update aborts the outgoing service worker's open fetches
 * (public/update-sw.js) so the new worker can take over at once. The page that
 * asked reloads; every other Ditto window keeps running with whatever images
 * were cut off mid-load. `trackFailedImages` records <img> loads that actually
 * failed (an `error` event, not a guess from `naturalWidth`, which is also 0
 * for an SVG with no intrinsic size), and `retryBrokenImages`, run once the new
 * worker controls the window, asks for them again.
 */

/** How long after a takeover an image still loading gets its one retry. */
const LATE_FAILURE_WINDOW_MS = 5000

// Bounded: in a long session with no update, failures pile up as rows are
// virtualized away. Detached images are pruned on every add.
const MAX_FAILED = 200
const failed = new Set<HTMLImageElement>()
// Images with a late-failure retry already armed, so a second takeover while
// one is still loading does not arm another.
const armed = new WeakSet<HTMLImageElement>()
let untrack: (() => void) | undefined
let installed = false

const record = (image: HTMLImageElement): void => {
  for (const entry of failed) if (!entry.isConnected) failed.delete(entry)
  failed.add(image)
  if (failed.size > MAX_FAILED) failed.delete(failed.values().next().value!)
}

/** Starts recording failed <img> loads for this document. Idempotent. */
export const trackFailedImages = (doc: Document = document): void => {
  if (untrack) return
  // `error` and `load` do not bubble from <img>, but they do capture.
  const onError = (event: Event) => {
    if (event.target instanceof HTMLImageElement) record(event.target)
  }
  const onLoad = (event: Event) => {
    if (event.target instanceof HTMLImageElement) failed.delete(event.target)
  }
  doc.addEventListener("error", onError, true)
  doc.addEventListener("load", onLoad, true)
  untrack = () => {
    doc.removeEventListener("error", onError, true)
    doc.removeEventListener("load", onLoad, true)
  }
}

const reload = (image: HTMLImageElement): boolean => {
  if (!image.isConnected) {
    failed.delete(image)
    return false
  }
  // Without a src there is nothing to ask for yet; keep it for the next pass.
  const src = image.getAttribute("src")
  if (!src) return false
  failed.delete(image)
  // Re-setting `src` restarts the load even when the value is unchanged.
  image.setAttribute("src", src)
  return true
}

/**
 * Retries every recorded failure once, and gives an image that is still
 * loading one retry if it fails shortly after: the aborted request's error can
 * reach the page after the worker change does. Returns how many were retried
 * now.
 */
export const retryBrokenImages = (doc: Document = document): number => {
  const retried = new Set<HTMLImageElement>()
  for (const image of [...failed]) if (reload(image)) retried.add(image)
  const deadline = Date.now() + LATE_FAILURE_WINDOW_MS
  for (const image of doc.querySelectorAll("img")) {
    // A retry just restarted makes its image incomplete; one retry each.
    if (image.complete || retried.has(image) || armed.has(image)) continue
    armed.add(image)
    const onError = () => {
      armed.delete(image)
      image.removeEventListener("load", onLoad)
      if (Date.now() <= deadline) reload(image)
    }
    const onLoad = () => {
      armed.delete(image)
      image.removeEventListener("error", onError)
    }
    image.addEventListener("error", onError, { once: true })
    image.addEventListener("load", onLoad, { once: true })
  }
  return retried.size
}

/**
 * Starts recording failures and retries them when the window changes worker
 * or the worker says an attempt failed (public/update-sw.js). Runs at app
 * start, before the update service's idle-deferred setup: a window can lose
 * images to another window's update before that setup has run.
 */
export const installImageRetry = (): void => {
  if (installed || typeof document === "undefined") return
  installed = true
  trackFailedImages()
  const container = navigator.serviceWorker
  if (!container?.addEventListener) return
  container.addEventListener("controllerchange", () => {
    retryBrokenImages()
  })
  container.addEventListener("message", (event: MessageEvent) => {
    if (event.data?.type === "DITTO_RETRY_IMAGES") retryBrokenImages()
  })
}

/** Test seam: detach the listeners and forget recorded failures. */
export const resetFailedImagesForTest = (): void => {
  untrack?.()
  untrack = undefined
  failed.clear()
}
