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
