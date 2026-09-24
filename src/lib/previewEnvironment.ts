/** Services in one controller-managed PR environment. Unknown hosts stay production. */
export type PreviewService =
  | "app"
  | "platform"
  | "admin"
  | "landing"
  | "backroom"
  | "api"
  | "share"

export function previewEnvironmentID(hostname: string): string | null {
  return (
    hostname
      .toLowerCase()
      .match(
        /^pr-([1-9]\d*)-(?:app|platform|admin|landing|backroom|api|share)\.heyditto\.ai$/
      )?.[1] ?? null
  )
}

export function previewServiceURL(
  service: PreviewService,
  hostname: string
): string | null {
  const id = previewEnvironmentID(hostname)
  return id ? `https://pr-${id}-${service}.heyditto.ai` : null
}

/** Firebase's raw PR channel is not a trusted session origin after the backend
 * is linked to its first-party app host. Send links for this exact pinned PR to
 * that host before the app makes its unauthenticated V2 door request. */
export function canonicalPreviewAppURL(
  current: URL,
  pinnedAPIBase: string | null
): string | null {
  const channel = current.hostname
    .toLowerCase()
    .match(/^(?:ditto-app-dev|ditto-v2)--pr([1-9]\d*)-[a-z0-9-]+\.web\.app$/)
  const api = pinnedAPIBase?.match(
    /^https:\/\/pr-([1-9]\d*)-api\.heyditto\.ai$/
  )
  if (!channel || !api || channel[1] !== api[1]) return null
  const canonical = new URL(current.href)
  canonical.host = `pr-${api[1]}-app.heyditto.ai`
  return canonical.href
}

const productionOrigins: Record<PreviewService, string> = {
  app: "https://app.heyditto.ai",
  platform: "https://developer.heyditto.ai",
  admin: "https://admin.heyditto.ai",
  landing: "https://heyditto.ai",
  backroom: "https://backroom.heyditto.ai",
  api: "https://api.heyditto.ai",
  share: "https://share.heyditto.ai",
}

export function serviceURL(
  service: PreviewService,
  path = "",
  hostname = typeof window === "undefined" ? "" : window.location.hostname
): string {
  const origin =
    previewServiceURL(service, hostname) ?? productionOrigins[service]
  return origin + (path && !path.startsWith("/") ? "/" : "") + path
}
