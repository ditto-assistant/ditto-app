/* Web Share Target for the installed web app (DITTO-3110).
 *
 * Imported into the Workbox-generated service worker via `importScripts`
 * (see vite.config.ts), which runs it before Workbox registers its own fetch
 * handlers, so this listener sees the share first.
 *
 * The manifest's `share_target` makes the OS share sheet POST multipart form
 * data to /share-target. A page cannot read a POST body, so the worker keeps
 * the shared fields and files in Cache Storage under a fresh id and redirects
 * to /?ditto_share=<id>. The app (src/lib/shareTarget/webShareTarget.ts) reads
 * that entry, deletes it and asks which agent should receive it.
 */

const SHARE_TARGET_PATH = "/share-target"
const SHARE_CACHE = "ditto-share-target"
const SHARE_PREFIX = "/__ditto-share/"
const SHARE_PARAM = "ditto_share"
const MAX_SHARED_FILES = 20

function shareEntryUrl(id, part) {
  return new URL(`${SHARE_PREFIX}${id}/${part}`, self.location.origin).href
}

async function saveShare(request) {
  const id = self.crypto.randomUUID()
  const form = await request.formData()
  const cache = await self.caches.open(SHARE_CACHE)
  const files = form
    .getAll("files")
    .filter((value) => typeof value !== "string" && value.size > 0)
  const kept = files.slice(0, MAX_SHARED_FILES)
  await Promise.all(
    kept.map((file, index) =>
      cache.put(
        shareEntryUrl(id, `file-${index}`),
        new Response(file, {
          headers: {
            "Content-Type": file.type || "application/octet-stream",
            "X-Ditto-File-Name": encodeURIComponent(file.name || "shared"),
          },
        })
      )
    )
  )
  const field = (name) => {
    const value = form.get(name)
    return typeof value === "string" ? value : ""
  }
  // The meta entry is written last: the app treats a share without one as
  // not there at all, so it never reads half a share.
  await cache.put(
    shareEntryUrl(id, "meta"),
    new Response(
      JSON.stringify({
        id,
        title: field("title"),
        text: field("text"),
        url: field("url"),
        files: kept.length,
        skippedFiles: files.length - kept.length,
        receivedAt: Date.now(),
      }),
      { headers: { "Content-Type": "application/json" } }
    )
  )
  return id
}

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "POST") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname !== SHARE_TARGET_PATH) return
  event.respondWith(
    saveShare(request).then(
      (id) => Response.redirect(`/?${SHARE_PARAM}=${id}`, 303),
      () => Response.redirect(`/?${SHARE_PARAM}=failed`, 303)
    )
  )
})
