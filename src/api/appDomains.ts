import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Feature flag that gates app domains end to end (DITTO-3548). */
export const APP_CUSTOM_DOMAINS_FLAG = "app_custom_domains"

export const AppDomainRecordSchema = z.object({
  type: z.enum(["CNAME", "TXT"]),
  name: z.string(),
  value: z.string(),
  purpose: z.enum(["routing", "ownership", "certificate", "provider"]),
  verified: z.boolean(),
  note: z.string().optional(),
})
export type AppDomainRecord = z.infer<typeof AppDomainRecordSchema>

export const AppDomainSchema = z.object({
  id: z.string(),
  hostname: z.string(),
  kind: z.enum(["platform", "custom"]),
  status: z.enum(["pending", "provisioning", "active"]),
  url: z.string(),
  lastError: z.string().optional(),
  records: z.array(AppDomainRecordSchema),
  createdAt: z.string(),
  lastCheckedAt: z.string().optional(),
  verifiedAt: z.string().optional(),
})
export type AppDomain = z.infer<typeof AppDomainSchema>

export const AppDomainsResponseSchema = z.object({
  platformDomain: z.string(),
  cnameTarget: z.string(),
  domains: z.array(AppDomainSchema),
  maxDomains: z.number(),
  edgeConfigured: z.boolean(),
})
export type AppDomainsResponse = z.infer<typeof AppDomainsResponseSchema>

/** Identifies one published app the way the redeploy route does. */
export interface AppDomainTarget {
  userId: string
  projectDir: string
  kgID: string
}

export function appDomainsPath(target: AppDomainTarget, suffix = ""): string {
  return `/api/v2/users/${encodeURIComponent(target.userId)}/agent/apps/${encodeURIComponent(target.projectDir)}/domains${suffix}?kg=${encodeURIComponent(target.kgID)}`
}

export function appDomainsQueryKey(target: AppDomainTarget) {
  return ["app-domains", target.userId, target.kgID, target.projectDir] as const
}

export function listAppDomains(
  target: AppDomainTarget
): Promise<AppDomainsResponse> {
  return fetchDittoAPIOrThrow(appDomainsPath(target), AppDomainsResponseSchema)
}

/** Claims `<subdomain>.heyditto.app` or registers a custom hostname. */
export function addAppDomain(
  target: AppDomainTarget,
  request: { subdomain: string } | { hostname: string }
): Promise<AppDomain> {
  return fetchDittoAPIOrThrow(appDomainsPath(target), AppDomainSchema, {
    method: "POST",
    body: request,
  })
}

/** Re-checks DNS and certificate state and advances the domain. */
export function checkAppDomain(
  target: AppDomainTarget,
  domainId: string
): Promise<AppDomain> {
  return fetchDittoAPIOrThrow(
    appDomainsPath(target, `/${encodeURIComponent(domainId)}/check`),
    AppDomainSchema,
    { method: "POST" }
  )
}

export async function removeAppDomain(
  target: AppDomainTarget,
  domainId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    appDomainsPath(target, `/${encodeURIComponent(domainId)}`),
    z.unknown(),
    { method: "DELETE" }
  )
}

/**
 * A platform label the backend accepts: 3 to 63 lowercase letters, digits and
 * single hyphens, not starting or ending with a hyphen (backend
 * ValidatePlatformLabel; reserved names are still refused there).
 */
const PLATFORM_LABEL = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/

function validPlatformLabel(label: string): boolean {
  return PLATFORM_LABEL.test(label) && !label.includes("--")
}

/**
 * Splits what a person typed into the request the backend expects: a bare
 * name ("my-shop") claims a platform subdomain, anything with a dot is a
 * domain they own. A full platform hostname ("my-shop.heyditto.app") is
 * treated as the bare name, since that is what the person meant. A pasted URL
 * is reduced to its hostname (scheme, userinfo, port, path dropped).
 * Returns null for anything that cannot be a valid request.
 */
export function parseDomainInput(
  raw: string,
  platformDomain: string
): { subdomain: string } | { hostname: string } | null {
  let value = raw.trim().toLowerCase()
  // Userinfo is only stripped from a real URL ("https://user@host"); a bare
  // "jane@example.com" or "mailto:" address is an email, not a domain.
  const isURL = /^[a-z][a-z0-9+.-]*:\/\//.test(value)
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "")
  if (isURL) value = value.replace(/^[^@]*@/, "").replace(/:\d*$/, "")
  value = value.replace(/\.$/, "")
  if (!value || /[^a-z0-9.\-\u0080-\uffff]/.test(value)) return null
  if (value.split(".").some((label) => label === "")) return null
  const suffix = `.${platformDomain}`
  if (value.endsWith(suffix)) {
    const label = value.slice(0, -suffix.length)
    return validPlatformLabel(label) ? { subdomain: label } : null
  }
  if (value.includes(".")) return { hostname: value }
  return validPlatformLabel(value) ? { subdomain: value } : null
}
