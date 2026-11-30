/**
 * Turning what a person types into "Website" into what the vault stores.
 *
 * People paste whatever is in their address bar ("https://github.com/login"),
 * type a bare host ("github.com"), or include a "www.". The vault wants a list
 * of hostnames the login may be filled into, and a SCREAMING_SNAKE_CASE name.
 * Neither is something a person should have to think about.
 */

/** Mirrors the backend's secret name rule (validate.go nameRe). */
const NAME_MAX = 64

/**
 * The hostname in a typed site, lowercased, or "" when it is not a site.
 * Accepts a full URL, a bare host, or a host with a path. A "*.example.com"
 * pattern is kept as typed: the vault matches it against subdomains.
 */
export function siteHost(input: string): string {
  const raw = input.trim().toLowerCase()
  if (!raw) return ""
  if (raw.startsWith("*.")) {
    const rest = siteHost(raw.slice(2))
    return rest ? `*.${rest}` : ""
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(raw)
    ? raw
    : `https://${raw}`
  let host: string
  try {
    const url = new URL(withScheme)
    if (url.protocol !== "https:" && url.protocol !== "http:") return ""
    host = url.hostname
  } catch {
    return ""
  }
  // A host needs a dot (or is localhost); "github" alone is a typo.
  if (host !== "localhost" && !host.includes(".")) return ""
  if (host.startsWith(".") || host.endsWith(".")) return ""
  return host
}

/**
 * The hosts a login for `site` may be filled into: the host, its "www." twin,
 * and any extra hosts the person listed. Never a wildcard the person did not
 * type, because a wildcard reaches every subdomain, including ones that serve
 * other people's pages.
 */
export function loginDomains(site: string, extra: string[] = []): string[] {
  const out: string[] = []
  const add = (host: string) => {
    if (host && !out.includes(host)) out.push(host)
  }
  const host = siteHost(site)
  add(host)
  if (host && !host.startsWith("*.") && host !== "localhost") {
    if (host.startsWith("www.")) add(host.slice(4))
    else if (host.split(".").length === 2) add(`www.${host}`)
  }
  for (const entry of extra) add(siteHost(entry))
  return out
}

/** A vault-safe login name for a host: `github.com` → `GITHUB_COM_LOGIN`. */
export function loginNameForHost(host: string): string {
  const stem = host
    .replace(/^\*\./, "")
    .replace(/^www\./, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  if (!stem) return ""
  // Names must start with a letter.
  const lettered = /^[A-Z]/.test(stem) ? stem : `SITE_${stem}`
  return `${lettered.slice(0, NAME_MAX - "_LOGIN".length - 3)}_LOGIN`
}

/**
 * A name for a new login that does not replace a saved one. Saving under an
 * existing name overwrites it, so a second account on the same site gets
 * `GITHUB_COM_LOGIN_2` instead of silently replacing the first.
 */
export function uniqueLoginName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken)
  if (!names.has(base)) return base
  for (let n = 2; n < 100; n++) {
    const candidate = `${base}_${n}`
    if (!names.has(candidate)) return candidate
  }
  return `${base}_${Date.now() % 100000}`
}

/** The site a saved login is for, for display: its first non-www host. */
export function loginSiteLabel(domains: readonly string[]): string {
  return (
    domains.find((d) => !d.startsWith("www.") && !d.startsWith("*.")) ??
    domains[0] ??
    ""
  )
}
