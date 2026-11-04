const DEFAULT_API_BASE = "https://api.heyditto.ai"

/**
 * The API the device link talks to. Overrides are limited to Ditto's own HTTPS
 * hosts; plain loopback is accepted only for the disposable smoke profile.
 */
export function resolveDesktopApiBase(
  override: string | undefined,
  allowLoopback: boolean
): string {
  if (!override) return DEFAULT_API_BASE
  let url: URL
  try {
    url = new URL(override)
  } catch {
    return DEFAULT_API_BASE
  }
  const loopback =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  const ditto =
    url.protocol === "https:" &&
    (url.hostname === "heyditto.ai" || url.hostname.endsWith(".heyditto.ai"))
  if (url.username || url.password || !(ditto || (loopback && allowLoopback)))
    return DEFAULT_API_BASE
  return url.origin
}
