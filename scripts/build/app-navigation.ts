// Workbox serializes this function into sw.js. Keep the matcher self-contained.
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
  if (!sameOrigin || request.mode !== "navigate") return false
  return ![
    /^\/api/,
    /^\/oauth\//,
    /^\/apps\/consent(?:\/|$)/,
    /^\/auth\/action(?:\/|$)/,
    /^\/__\//,
    /^\/connect\/desktop-google/,
  ].some((rule) => rule.test(url.pathname))
}

// Keep index.html out of precacheAndRoute's automatic "/" and clean URL
// matches. Only an actual network failure should return the installed shell.
export const offlineShell = "index.html?ditto-offline=1"
export const navigationRoute = {
  urlPattern: isAppNavigation,
  handler: "NetworkOnly" as const,
  options: { precacheFallback: { fallbackURL: offlineShell } },
}

// This route runs only after Workbox has missed the current precache.
// While the new worker controls an older page, that page may still lazy-load
// hashed chunks which Hosting has rotated out. Never serve legacy HTML.
export const legacyAssetRoute = {
  urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
    sameOrigin && /^\/assets\/[^/]+-[\w-]{8,}\.(js|css)$/.test(url.pathname),
  handler: async ({ request }: { request: Request }) => {
    const cacheName = "workbox-precache-v2-" + self.location.origin + "/"
    return (await caches.match(request, { cacheName, ignoreSearch: true })) ?? fetch(request)
  },
}
