/**
 * Deciding whether a preview hostname is missing or merely invisible.
 *
 * Ephemeral preview jobs run on self-hosted macOS runners, where `fetch`
 * resolves through getaddrinfo and therefore through mDNSResponder, which
 * caches NXDOMAIN for the zone's SOA minimum — 1800s on heyditto.ai. Any lookup
 * of the preview hostname before Terraform creates the record (someone running
 * curl against the URL the "preview requested" comment prints, or an earlier
 * attempt on the same PR) makes that name unresolvable on that runner for the
 * next half hour, whatever public DNS says. Every account then fails with
 * `getaddrinfo ENOTFOUND` and nothing distinguishes it from a preview that
 * never came up.
 *
 * Telling those apart needs a second opinion from a resolver that CANNOT have
 * been poisoned by the same lookup. `dns.resolve4` is not that: it uses the
 * recursives in `dns.getServers()`, which are the ones the OS forwards to, and
 * they honour the same negative TTL — so in the very case this exists to
 * diagnose, both paths can fail and a naive cross-check would confidently
 * report "not published". The authoritative nameservers for the zone are the
 * second opinion, because a negative answer never gets cached there.
 *
 * Everything is injected so this is testable without touching the network.
 */

/** What one probe of the two paths concluded. */
export type PreviewDNSVerdict =
  | { kind: "resolved" }
  | { kind: "skipped"; reason: string }
  /** Authoritative DNS has the record; only this host cannot see it. */
  | { kind: "stale-cache"; host: string; addresses: string[] }
  /** Authoritative DNS does not have it either: the lane is genuinely absent. */
  | { kind: "absent"; host: string }
  /** The second opinion could not be obtained, so nothing is proven. */
  | { kind: "inconclusive"; host: string; reason: string }

export interface PreviewDNSDeps {
  /** getaddrinfo — the path `fetch` takes. */
  lookup: (host: string) => Promise<unknown>
  /**
   * Asks the zone's AUTHORITATIVE nameservers, bypassing every cache. Should
   * return both A and AAAA: a lane whose AAAA publishes first would otherwise
   * look absent on an A-only check.
   */
  authoritative: (host: string) => Promise<string[]>
  sleep: (ms: number) => Promise<void>
  now: () => number
  log: (message: string) => void
}

/**
 * Resolver errors that mean "no answer yet" rather than "this is broken".
 *
 * ENOTFOUND is the poisoned-cache signature, but a runner also sees transient
 * resolver failures, and treating those as fatal would turn a blip that used to
 * cost one account into a job that mints none.
 */
const RETRYABLE = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENODATA",
  "ESERVFAIL",
  "ETIMEOUT",
  "ETIMEDOUT",
])

/**
 * Hosts that never involve DNS, so probing them would spin for the full
 * timeout on a purely local run.
 *
 * `new URL(...).hostname` keeps the brackets on an IPv6 literal, which is why
 * `[::1]` is listed in the form it actually arrives in. Bare IP literals
 * short-circuit inside getaddrinfo anyway; the ones that matter here are the
 * loopback NAMES and anything without a dot, which cannot be a public record.
 */
export function skipReason(host: string): string | undefined {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase()
  if (bare === "localhost" || bare === "127.0.0.1" || bare === "::1")
    return "loopback"
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare) || bare.includes(":"))
    return "IP literal"
  if (!bare.includes(".")) return "not a public hostname"
  if (bare.endsWith(".local") || bare.endsWith(".localdomain"))
    return "local-network name"
  return undefined
}

/**
 * Polls until the hostname resolves the way fetch will, and otherwise says
 * which of the two failures this is.
 *
 * Never throws for a DNS condition: the caller still wants to mint what it can
 * and post the sticky comment with per-account errors. Losing that comment was
 * a worse outcome than the confusing error it replaced.
 */
export async function probePreviewDNS(
  apiURL: string,
  deps: PreviewDNSDeps,
  timeoutMs = 240_000
): Promise<PreviewDNSVerdict> {
  const host = new URL(apiURL).hostname
  const skip = skipReason(host)
  if (skip) return { kind: "skipped", reason: skip }

  const deadline = deps.now() + timeoutMs
  let authoritativeAddresses: string[] = []
  let authoritativeError = ""
  let probed = false

  for (;;) {
    try {
      await deps.lookup(host)
      return { kind: "resolved" }
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code ?? ""
      if (!RETRYABLE.has(code)) throw cause
    }
    try {
      const answer = await deps.authoritative(host)
      // Once the authority has shown us the record, that fact stands: a
      // transient failure on the LAST of ~24 polls must not downgrade a known
      // stale-cache to "we could not tell".
      if (answer.length > 0) authoritativeAddresses = answer
      authoritativeError = ""
      probed = true
    } catch (cause) {
      // Deliberately NOT clearing authoritativeAddresses: a sighting stands.
      authoritativeError =
        (cause as NodeJS.ErrnoException).code ?? String(cause)
      // Only a real negative answer counts as having asked. ENOTFOUND/ENODATA
      // from the authority means the record is not there; anything else means
      // the question could not be put, which proves nothing either way.
      probed =
        authoritativeError === "ENOTFOUND" || authoritativeError === "ENODATA"
    }
    if (deps.now() >= deadline) break
    deps.log(
      `preview-accounts: ${host} does not resolve here yet (authoritative: ${
        authoritativeAddresses.length
          ? authoritativeAddresses.join(", ")
          : authoritativeError || "no answer"
      }); waiting…`
    )
    await deps.sleep(10_000)
  }

  if (authoritativeAddresses.length > 0)
    return { kind: "stale-cache", host, addresses: authoritativeAddresses }
  if (!probed)
    return {
      kind: "inconclusive",
      host,
      reason: authoritativeError || "the authoritative check could not run",
    }
  return { kind: "absent", host }
}

/** The operator-facing explanation for a verdict, or undefined when fine. */
export function describePreviewDNS(
  verdict: PreviewDNSVerdict
): string | undefined {
  switch (verdict.kind) {
    case "resolved":
    case "skipped":
      return undefined
    case "stale-cache":
      return (
        `preview-accounts: ${verdict.host} resolves at the zone's authoritative ` +
        `nameservers (${verdict.addresses.join(", ")}) but not through ` +
        `getaddrinfo on this runner. That is a stale NXDOMAIN in a resolver ` +
        `cache on the path from this host, most often left by a lookup made ` +
        `before the record existed. It clears itself after the zone's negative ` +
        `TTL (30 minutes on heyditto.ai); a macOS runner can be cleared at once ` +
        `with "sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder". ` +
        `Nothing is wrong with the preview itself — re-run this job.`
      )
    case "absent":
      return (
        `preview-accounts: ${verdict.host} does not exist at the zone's ` +
        `authoritative nameservers. The preview lane is not published — check ` +
        `the deploy step and Cloudflare rather than retrying this job.`
      )
    case "inconclusive":
      return (
        `preview-accounts: ${verdict.host} does not resolve here, and the ` +
        `authoritative cross-check could not run (${verdict.reason}), so this ` +
        `cannot say whether the lane is missing or merely invisible from this ` +
        `runner. Check https://${verdict.host} from another network.`
      )
  }
}
