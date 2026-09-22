/**
 * The egress allowlist: the hosts a secret may be sent to.
 *
 * A blank list used to mean "send this anywhere", which is not a default a
 * credential store may have. The backend now refuses a write that says nothing
 * (`RequireHostDecision`), and the permissive answer has to be written down as
 * `["*"]` — the `secrets.AnyHost` entry. So the form offers two answers and
 * always sends one of them; there is no third state a user can leave behind.
 *
 * The rules below mirror the server's `NormalizeHost` / `NormalizeHosts`
 * (pkg/services/secrets/validate.go) so the form can say what is wrong with a
 * host someone typed. That mirroring is worth the duplication for one reason:
 * the backend's 400 body carries only "invalid secrets request". Its detail
 * goes to the log, not the response, so a refusal this module does not catch
 * reaches the user with nothing in it to act on.
 *
 * The server stays authoritative. It revalidates every entry, and the form
 * renders whatever it refuses against the destinations field.
 */

/** The explicit "this secret may go anywhere" entry. `secrets.AnyHost` server-side. */
export const ANY_HOST = "*"

/**
 * Which answer a secret carries. `named` is the safe one and the form's
 * default; `any` is the written-down permissive answer.
 */
export type HostAllowlistMode = "named" | "any"

/**
 * Suffixes anyone can register under, which a wildcard may not be anchored at:
 * `*.com` matches every site on the internet, which defeats the control rather
 * than widening it.
 *
 * Mirrors the backend's deliberately short static set rather than the Public
 * Suffix List, for the same reason it gives: the realistic mistake is someone
 * typing `*.com`, not an exotic suffix. If the two lists drift, the server
 * refuses and the form reports that refusal.
 */
const COMMON_PUBLIC_SUFFIXES = new Set([
  "com",
  "net",
  "org",
  "io",
  "co",
  "ai",
  "dev",
  "app",
  "edu",
  "gov",
  "mil",
  "int",
  "info",
  "biz",
  "me",
  "sh",
  "cloud",
  "xyz",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "com.br",
  "com.cn",
  "co.jp",
  "co.in",
  "github.io",
  "vercel.app",
  "herokuapp.com",
  "netlify.app",
  "cloudfront.net",
  "azurewebsites.net",
  "appspot.com",
  "pages.dev",
  "workers.dev",
  "run.app",
])

/**
 * Why an allowlist was refused. A code rather than a sentence so the rules stay
 * testable without pinning English, and so the wording lives with the form.
 */
export type HostAllowlistIssue =
  | { code: "empty" }
  | { code: "wildcard_entry" }
  | { code: "invalid"; host: string }
  | { code: "public_suffix"; host: string; suffix: string }

export type HostAllowlistResult =
  | { ok: true; hosts: string[] }
  | { ok: false; issue: HostAllowlistIssue }

/** A single label is a TLD, not a host anyone should wildcard over. */
function isPublicSuffix(bare: string): boolean {
  if (!bare.includes(".")) return true
  return COMMON_PUBLIC_SUFFIXES.has(bare)
}

/**
 * Drops a port so `api.stripe.com:443` and `api.stripe.com` are one host. The
 * bracketed branch keeps an IPv6 literal's own colons out of it.
 */
function stripPort(host: string): string {
  const bracketed = /^\[([^\]]*)\](?::\d*)?$/.exec(host)
  if (bracketed) return bracketed[1]
  const parts = host.split(":")
  if (parts.length === 2 && /^\d*$/.test(parts[1])) return parts[0]
  return host
}

type NormalizedHost = { host: string } | { issue: HostAllowlistIssue }

/**
 * Canonicalizes one entry: lowercased, with any scheme, path and port dropped,
 * so the stored value is the bare hostname the egress check compares against.
 * A pasted URL is accepted, because that is what people have on the clipboard.
 */
function normalizeHost(entry: string): NormalizedHost {
  const original = entry.trim()
  let host = original.toLowerCase()
  if (host === "") return { issue: { code: "invalid", host: original } }
  if (host === ANY_HOST) return { host: ANY_HOST }

  const scheme = host.indexOf("://")
  if (scheme >= 0) host = host.slice(scheme + 3)
  const pathStart = host.search(/[/?#]/)
  if (pathStart >= 0) host = host.slice(0, pathStart)
  host = stripPort(host)

  // A leading dot is how people write "this domain and its subdomains".
  if (host.startsWith(".")) host = `*${host}`
  const wildcard = host.startsWith("*.")
  // A trailing dot is the fully qualified form of the same name, so
  // "github.com." and "github.com" must not be two different hosts.
  const bare = (wildcard ? host.slice(2) : host).replace(/\.$/, "")

  if (bare === "" || /[*:\s]/.test(bare)) {
    return { issue: { code: "invalid", host: original } }
  }
  if (wildcard && isPublicSuffix(bare)) {
    return {
      issue: { code: "public_suffix", host: `*.${bare}`, suffix: bare },
    }
  }
  return { host: wildcard ? `*.${bare}` : bare }
}

/**
 * Turns the form's two controls into the array the API takes.
 *
 * `any` short-circuits to `["*"]` without reading the text field, so switching
 * to it never smuggles half-typed hosts into a secret that is about to be
 * allowed everywhere.
 */
export function resolveHostAllowlist(
  mode: HostAllowlistMode,
  raw: string
): HostAllowlistResult {
  if (mode === "any") return { ok: true, hosts: [ANY_HOST] }

  const entries = raw
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  if (entries.length === 0) return { ok: false, issue: { code: "empty" } }

  const hosts: string[] = []
  for (const entry of entries) {
    const result = normalizeHost(entry)
    if ("issue" in result) return { ok: false, issue: result.issue }
    if (!hosts.includes(result.host)) hosts.push(result.host)
  }
  // Typing the wildcard into the named list is always the wrong door. On its
  // own it hides an unrestricted secret behind a control that reads as a
  // restriction; beside named hosts it subsumes them, which the server refuses
  // outright. The picker is where that answer belongs.
  if (hosts.includes(ANY_HOST)) {
    return { ok: false, issue: { code: "wildcard_entry" } }
  }
  hosts.sort()
  return { ok: true, hosts }
}

/** Which control a stored allowlist should open in. */
export function hostAllowlistMode(hosts: readonly string[]): HostAllowlistMode {
  return hosts.includes(ANY_HOST) ? "any" : "named"
}

/**
 * True for a secret written before the allowlist was required.
 *
 * The backend keeps these working: an empty array is indistinguishable from
 * "never asked", so flipping it to deny would break stored credentials at the
 * moment of use. It reads as unrestricted, so the UI has to say so rather than
 * showing an empty list that looks like a limit.
 */
export function hasUnsetHostAllowlist(hosts: readonly string[]): boolean {
  return hosts.length === 0
}

/**
 * The destinations a secret allows, as one phrase for a list row. An unset
 * allowlist and an explicit `["*"]` read the same to a user, because they mean
 * the same thing at release time; the list marks the unset one separately.
 */
export function allowedHostsLabel(hosts: readonly string[]): string {
  if (hasUnsetHostAllowlist(hosts) || hosts.includes(ANY_HOST)) {
    return "any destination"
  }
  return hosts.join(", ")
}
