// Native-app schemes the backend accepts as a redirect_uri at all
// (isAllowedCursorMCPRedirectURI). Everything else it registers is https or
// loopback http.
const NATIVE_APP_REDIRECT_SCHEMES = new Set(["cursor:"])

const LOOPBACK_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"]

/**
 * Whether the consent page may navigate to a redirect the backend returned for
 * `redirectUri`, the redirect_uri it validated against the client's
 * registration. Only https, loopback http, or a supported native-app scheme,
 * and only the same scheme, host and path as that redirect_uri: the backend
 * appends the code or error to it and never points anywhere else. Unknown
 * schemes (intent:, ms-msdt:, javascript:, data:, …) are always refused.
 */
export function isNavigableOAuthRedirect(
  value: string,
  redirectUri: string
): boolean {
  let url: URL
  let registered: URL
  try {
    url = new URL(value)
    registered = new URL(redirectUri)
  } catch {
    return false
  }
  if (
    url.protocol !== registered.protocol ||
    url.host !== registered.host ||
    url.pathname !== registered.pathname ||
    url.username ||
    url.password
  )
    return false
  if (url.protocol === "https:") return true
  if (url.protocol === "http:") return LOOPBACK_HOSTNAMES.includes(url.hostname)
  return NATIVE_APP_REDIRECT_SCHEMES.has(url.protocol)
}
