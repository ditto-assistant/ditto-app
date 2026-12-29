// Workbox serializes this function into sw.js. Keep the matcher self-contained
// and a single expression, like the plugin functions below.
// Never fall back to an offline app for OAuth, API or hosting-owned requests.
export function isAppNavigation({
  request,
  sameOrigin,
  url,
}: {
  request: Request
  sameOrigin: boolean
  url: URL
}) {
  return (
    sameOrigin &&
    request.mode === "navigate" &&
    ![
      /^\/api/,
      /^\/oauth\//,
      /^\/apps\/consent(?:\/|$)/,
      /^\/auth\/action(?:\/|$)/,
      /^\/__\//,
      /^\/connect\/desktop-google/,
    ].some((rule) => rule.test(url.pathname))
  )
}

// Keep index.html out of precacheAndRoute's automatic "/" and clean URL
// matches. Only an actual network failure should return the installed shell.
export const offlineShell = "index.html?ditto-offline=1"
export const navigationRoute = {
  urlPattern: isAppNavigation,
  handler: "NetworkOnly" as const,
  options: { precacheFallback: { fallbackURL: offlineShell } },
}

// Every build chunk outside the app shell, cached once it is used. This route
// runs only after Workbox has missed the current precache. Content-hashed names
// make CacheFirst safe: a name never changes meaning, so a cached chunk can
// serve the open tab that asked for it across any number of releases. (A
// StaleWhileRevalidate cache of UNHASHED modules could mix two builds.)
//
// The plugin functions are serialized into sw.js, so each must stay
// self-contained. Workbox also joins each one onto a single line, and Vite's
// native config loader passes it this source as written, so keep each a single
// expression with no comments inside: a line break cannot end a statement.
export const lazyAssetRoute = {
  urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
    sameOrigin && /^\/assets\/[^/]+-[\w-]{8,}\.(js|css)$/.test(url.pathname),
  handler: "CacheFirst" as const,
  options: {
    cacheName: "lazy-assets",
    // Roughly one release's worth of lazy chunks; the least recently used go
    // first, which is what a superseded build becomes.
    expiration: {
      maxEntries: 400,
      maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      purgeOnQuotaError: true,
    },
    plugins: [
      {
        // Pages migrated from the pre-"ditto-online" worker may still
        // lazy-load chunks that only its precache holds. Read-only: a hit is
        // served without being copied into this cache.
        cachedResponseWillBeUsed: async ({
          request,
          cachedResponse,
        }: {
          request: Request
          cachedResponse?: Response
        }) =>
          cachedResponse ??
          caches.match(request, {
            cacheName:
              "workbox-precache-v2-" +
              (self as unknown as { registration: ServiceWorkerRegistration })
                .registration.scope,
            ignoreSearch: true,
          }),
        // A host that answers a missing chunk with the HTML shell must not
        // have that page cached under the chunk's name.
        cacheWillUpdate: async ({ response }: { response: Response }) =>
          response.status === 200 &&
          /javascript|css/.test(response.headers.get("content-type") ?? "")
            ? response
            : null,
        // One more try after a dropped connection. The page reads a failed
        // chunk as "this build is outdated", which a network blip is not.
        // A chunk the host no longer has is a 404, not an error, and is
        // reported at once.
        handlerDidError: ({ request }: { request: Request }) =>
          new Promise((resolve) => setTimeout(resolve, 1000))
            .then(() => fetch(request))
            .catch(() => undefined),
      },
    ],
  },
}

// Icons and artwork from public/ keep their names across releases, so the
// CacheFirst "images" route would show old artwork for a month. Serve the
// cached copy and refresh it behind.
export const staticImageRoute = {
  urlPattern: ({
    request,
    sameOrigin,
    url,
  }: {
    request: Request
    sameOrigin: boolean
    url: URL
  }) =>
    sameOrigin &&
    request.destination === "image" &&
    /^\/(assets|icons|placeholders)\//.test(url.pathname),
  handler: "StaleWhileRevalidate" as const,
  options: {
    cacheName: "static-images",
    expiration: { maxEntries: 80, purgeOnQuotaError: true },
  },
}
