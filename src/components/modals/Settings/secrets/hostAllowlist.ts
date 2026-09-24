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
 * host someone typed. What the duplication buys is LATENCY, not detail: the
 * backend's 400 names the rule it refused on (`code`, backend #2843), so a
 * refusal this module misses still arrives with something to act on. It arrives
 * a round trip later, though, and `*.com` should be caught while it is being
 * typed rather than after a save that was never going to work.
 *
 * The server stays authoritative. It revalidates every entry, and a refusal it
 * makes that this module did not is rendered against the field its code names.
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
  | { code: "wildcard_over_ip"; host: string }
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
 * True for a port, or for the empty string after a bare trailing colon. Mirrors
 * the server's `isPort`, which is deliberately loose about the value and strict
 * about the shape: what matters is that a port is what follows the colon, not
 * that the number is reachable.
 */
function isPort(part: string): boolean {
  return part.length <= 5 && /^\d*$/.test(part)
}

/** Nothing, or a ":port", after a bracketed IPv6 literal. */
function isPortSuffix(rest: string): boolean {
  if (rest === "") return true
  return rest.startsWith(":") && isPort(rest.slice(1))
}

/**
 * An IPv4 literal in its canonical spelling, or undefined.
 *
 * Four decimal octets, no leading zeros — the same shape Go's `netip.ParseAddr`
 * takes, so the mirror does not accept a form the server will turn down. The
 * canonical spelling of a dotted quad is the quad itself.
 */
function parseIPv4(host: string): string | undefined {
  const octets = host.split(".")
  if (octets.length !== 4) return undefined
  for (const octet of octets) {
    if (!/^\d{1,3}$/.test(octet)) return undefined
    if (octet.length > 1 && octet.startsWith("0")) return undefined
    if (Number(octet) > 255) return undefined
  }
  return host
}

/**
 * An IPv6 literal in its canonical spelling, or undefined.
 *
 * The URL parser does the work, because it serializes to RFC 5952 — the same
 * zero-compressed spelling `netip.Addr.String()` produces — and hand-rolling
 * that is a lot of code to get subtly wrong. So "[::1]", "::1" and
 * "0:0:0:0:0:0:0:1" end up as one entry rather than three that each match a
 * different URL.
 */
function parseIPv6(host: string): string | undefined {
  if (!host.includes(":")) return undefined
  let address: string
  try {
    const hostname = new URL(`http://[${host}]`).hostname
    if (!hostname.startsWith("[") || !hostname.endsWith("]")) return undefined
    address = hostname.slice(1, -1)
  } catch {
    return undefined
  }
  // The one place the two serializers part company: Go writes an IPv4-mapped
  // address in its dotted form ("::ffff:1.2.3.4") and the URL parser writes the
  // hex groups ("::ffff:102:304"). One address, and it must not read as two
  // entries in the field.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address)
  if (!mapped) return address
  const high = Number.parseInt(mapped[1], 16)
  const low = Number.parseInt(mapped[2], 16)
  return `::ffff:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
}

/** An IP literal in its canonical spelling, or undefined for a name. */
function parseIPLiteral(host: string): string | undefined {
  return host.includes(":") ? parseIPv6(host) : parseIPv4(host)
}

/** Whether a bare host is an address rather than a name. */
function isIPLiteral(host: string): boolean {
  return parseIPLiteral(host) !== undefined
}

/**
 * Reduces a URL authority to its bare hostname, or undefined when what is left
 * is not a hostname at all. Mirrors the server's `parseHostAuthority`.
 *
 * The rule it exists to enforce is that a wrong entry is a REFUSAL, not a
 * value. Splitting an authority at a colon without checking either side is what
 * turned a pasted "admin:pass@api.stripe.com" into the destination "admin"
 * (backend #2843): an allowlist that can never match the site the user meant,
 * and a stored row naming one they never typed.
 */
function parseHostAuthority(authority: string): string | undefined {
  // Userinfo runs to the LAST "@": RFC 3986 allows one inside the password, so
  // taking the first would leave the rest of the credential in the host.
  const at = authority.lastIndexOf("@")
  if (at >= 0) authority = authority.slice(at + 1)

  let host = authority
  if (authority.startsWith("[")) {
    // The bracketed form is reserved for an IPv6 literal. Anything else inside
    // brackets is malformed rather than a host worth guessing at.
    const end = authority.indexOf("]")
    if (end < 0 || !isPortSuffix(authority.slice(end + 1))) return undefined
    return parseIPv6(authority.slice(1, end))
  }
  const colon = authority.indexOf(":")
  if (colon >= 0 && colon === authority.lastIndexOf(":")) {
    // Exactly one colon is host:port — but only when the right side really is a
    // port. "admin:pass" is userinfo someone pasted without a host.
    if (!isPort(authority.slice(colon + 1))) return undefined
    host = authority.slice(0, colon)
  }
  // A trailing dot is the fully qualified form of the same name, so
  // "github.com." and "github.com" must not be two different hosts.
  host = host.replace(/\.$/, "")
  if (host === "") return undefined

  const address = parseIPLiteral(host)
  if (address !== undefined) return address
  // Two or more colons that are not an address, a wildcard in the middle of a
  // name, whitespace, a stray bracket: not a hostname, and not something to
  // keep a fragment of.
  if (/[*:@[\]/?#\s]/.test(host)) return undefined
  return host
}

/** How much of a rejected entry a message repeats back. The server's cap too. */
const MAX_ECHOED_ENTRY = 80

/**
 * Renders a rejected entry for a message someone is going to read.
 *
 * A destinations field is where people paste a URL, and a URL's authority can
 * carry a token or a password. Quoting the entry verbatim would put that on
 * screen, so everything up to the last "@" goes and the remainder is capped —
 * the same treatment the server's `echoEntry` gives it before putting an entry
 * in a response body or a log line.
 */
function echoEntry(entry: string): string {
  const at = entry.lastIndexOf("@")
  const shown = at >= 0 ? `…${entry.slice(at + 1)}` : entry
  const characters = [...shown]
  if (characters.length <= MAX_ECHOED_ENTRY) return shown
  return `${characters.slice(0, MAX_ECHOED_ENTRY).join("")}…`
}

type NormalizedHost = { host: string } | { issue: HostAllowlistIssue }

/**
 * Canonicalizes one entry: lowercased, with any scheme, path, userinfo and port
 * dropped, so the stored value is the bare hostname the egress check compares
 * against. A pasted URL is accepted, because that is what people have on the
 * clipboard — including one with credentials in it, whose host is the part that
 * was meant.
 */
function normalizeHost(raw: string): NormalizedHost {
  let host = raw.trim().toLowerCase()
  if (host === "") return { issue: { code: "invalid", host: "" } }
  if (host === ANY_HOST) return { host: ANY_HOST }

  const scheme = host.indexOf("://")
  if (scheme >= 0) host = host.slice(scheme + 3)
  const pathStart = host.search(/[/?#]/)
  if (pathStart >= 0) host = host.slice(0, pathStart)

  // What a refusal echoes back: the authority as the user wrote it, before the
  // wildcard marker comes off, so the message names the thing they typed.
  const entry = host

  // A leading dot and a "*." are both how people write "this domain and its
  // subdomains". The marker comes off before the parse, because it is not part
  // of any hostname, and goes back on in the "*." spelling the matcher expects.
  let wildcard = false
  if (host.startsWith("*.")) {
    wildcard = true
    host = host.slice(2)
  } else if (host.startsWith(".")) {
    wildcard = true
    host = host.slice(1)
  }

  const bare = parseHostAuthority(host)
  if (bare === undefined) {
    return { issue: { code: "invalid", host: echoEntry(entry) } }
  }
  if (!wildcard) return { host: bare }
  // A wildcard needs labels to wildcard over. Anchored at an address it can
  // never match anything, because the match asks for a name ENDING in the entry.
  if (isIPLiteral(bare)) {
    return { issue: { code: "wildcard_over_ip", host: echoEntry(entry) } }
  }
  if (isPublicSuffix(bare)) {
    return {
      issue: {
        code: "public_suffix",
        host: echoEntry(`*.${bare}`),
        suffix: echoEntry(bare),
      },
    }
  }
  return { host: `*.${bare}` }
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

// --- What the server refused ------------------------------------------------

export interface SecretsRefusal {
  /** Which control of the form the refusal belongs under. */
  field: "hosts" | "surfaces"
  /**
   * The mirror's own issue, so both paths say the same thing — used where the
   * form's wording is the better of the two.
   *
   * Absent where the server's sentence is: a rule that names the offending
   * ENTRY cannot be rendered from the code alone, because the code does not
   * carry which of several destinations was the problem.
   */
  issue?: HostAllowlistIssue
}

/**
 * The stable codes a 400 from `/api/v5/secrets` carries (backend #2843), mapped
 * onto the field and the wording that answer them.
 *
 * They are frozen strings server-side — renaming one there is a breaking API
 * change — so matching on them is safe in a way that matching on the sentence
 * never was.
 */
const SERVER_REFUSALS = new Map<string, SecretsRefusal>([
  // These two point at a CONTROL rather than at an entry, and "Any destination"
  // is the form's own name for it. The server cannot say that sentence; the
  // form can, so the form's copy wins.
  ["allowed_hosts_required", { field: "hosts", issue: { code: "empty" } }],
  [
    "wildcard_mixed_with_named_hosts",
    { field: "hosts", issue: { code: "wildcard_entry" } },
  ],
  // These name an entry, so the server's sentence is the only one that can say
  // WHICH. It is safe to render: the server sanitises an echoed entry (dropping
  // userinfo, capping the length) for exactly this reason.
  ["invalid_host", { field: "hosts" }],
  ["wildcard_over_public_suffix", { field: "hosts" }],
  // The surfaces picker is built from the server's own vocabulary, so this only
  // fires when that list moved under a form that was already open.
  ["unknown_allowed_surface", { field: "surfaces" }],
])

/**
 * The field and wording a coded refusal belongs to.
 *
 * Undefined for a refusal with no code — an uncoded rule, or an older backend —
 * and for a code this client is too old to know. Both are the case the form's
 * generic sentence exists for: a newer code must not render as a blank field
 * error.
 */
export function secretsRefusal(
  code: string | undefined
): SecretsRefusal | undefined {
  if (!code) return undefined
  return SERVER_REFUSALS.get(code)
}
