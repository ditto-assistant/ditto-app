/**
 * Re-requests every image on the page whose load failed.
 *
 * Pressing Update aborts the outgoing service worker's open fetches
 * (public/update-sw.js) so the new worker can take over at once. The page that
 * asked reloads; every other Ditto window keeps running and is left with the
 * images that were cut off mid-load. Once the new worker controls the window,
 * this asks for them again.
 *
 * Re-setting `src` restarts the load even when the value is unchanged. Images
 * not yet requested (`loading="lazy"` off screen) are not `complete` and are
 * left alone; an image that failed for another reason is tried once more.
 * Returns how many were retried.
 */
export const retryBrokenImages = (root: ParentNode = document): number => {
  let retried = 0
  for (const image of root.querySelectorAll("img")) {
    const src = image.getAttribute("src")
    if (!src || !image.complete || image.naturalWidth > 0) continue
    image.setAttribute("src", src)
    retried += 1
  }
  return retried
}
