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

export const AppDomainDNSSetupSchema = z.object({
  provider: z.string(),
  providerName: z.string(),
  domainConnectUrl: z.string().optional(),
  tokenCreateUrl: z.string().optional(),
  dashboardUrl: z.string().optional(),
})
export type AppDomainDNSSetup = z.infer<typeof AppDomainDNSSetupSchema>

export const AppDomainAllowanceSchema = z.object({
  planName: z.string(),
  platformUsed: z.number(),
  platformLimit: z.number(),
  staticPlatformUsed: z.number().optional(),
  staticPlatformLimit: z.number().optional(),
  dynamicPlatformUsed: z.number().optional(),
  dynamicPlatformLimit: z.number().optional(),
  customUsed: z.number(),
  customIncluded: z.number(),
  customHardLimit: z.number(),
  extraCustomMonthlyCents: z.number(),
  customDomainsAllowed: z.boolean().optional(),
  canPayExtra: z.boolean(),
})
export type AppDomainAllowance = z.infer<typeof AppDomainAllowanceSchema>

export const AppDomainSchema = z.object({
  id: z.string(),
  hostname: z.string(),
  kind: z.enum(["platform", "custom"]),
  targetKind: z.enum(["site", "artifact", "static_bundle"]).optional(),
  targetArtifactId: z.string().optional(),
  targetBundleId: z.string().optional(),
  status: z.enum(["pending", "provisioning", "active"]),
  url: z.string(),
  lastError: z.string().optional(),
  records: z.array(AppDomainRecordSchema),
  dnsSetup: AppDomainDNSSetupSchema.optional(),
  isPaidExtra: z.boolean().optional(),
  billedThrough: z.string().optional(),
  billingUnpaidSince: z.string().optional(),
  createdAt: z.string(),
  lastCheckedAt: z.string().optional(),
  verifiedAt: z.string().optional(),
})
export type AppDomain = z.infer<typeof AppDomainSchema>

export const AppDomainsResponseSchema = z.object({
  platformDomain: z.string(),
  cnameTarget: z.string(),
  allowance: AppDomainAllowanceSchema.optional(),
  domains: z.array(AppDomainSchema),
  maxDomains: z.number(),
  edgeConfigured: z.boolean(),
})
export type AppDomainsResponse = z.infer<typeof AppDomainsResponseSchema>

export const CloudflareApplyResponseSchema = z.object({
  domain: AppDomainSchema,
  appliedRecords: z.number(),
})
export type CloudflareApplyResponse = z.infer<
  typeof CloudflareApplyResponseSchema
>

/** Identifies one published Site (app project) under the unified domain model. */
export interface SiteAppDomainTarget {
  kind?: "site"
  userId: string
  projectDir: string
  kgID: string
}

/** Identifies one published Artifact under the unified domain model. */
export interface ArtifactAppDomainTarget {
  kind: "artifact"
  userId: string
  artifactId: string
  agentId?: string
  kgID: string
}

/** Identifies one published Site (app project) or Artifact under the unified domain model. */
export type AppDomainTarget = SiteAppDomainTarget | ArtifactAppDomainTarget

function normalizedArtifactAgentId(agentId?: string): string {
  const trimmed = agentId?.trim()
  return trimmed ? trimmed : "main"
}

export function appDomainTargetKey(target: AppDomainTarget): string {
  if (target.kind === "artifact") {
    return `artifact:${target.userId}:${target.kgID}:${normalizedArtifactAgentId(target.agentId)}:${target.artifactId}`
  }
  return `site:${target.userId}:${target.kgID}:${target.projectDir}`
}

export function appDomainsPath(target: AppDomainTarget, suffix = ""): string {
  if (target.kind === "artifact") {
    const agent = encodeURIComponent(normalizedArtifactAgentId(target.agentId))
    return `/api/v2/users/${encodeURIComponent(target.userId)}/artifacts/${encodeURIComponent(target.artifactId)}/domains${suffix}?kg=${encodeURIComponent(target.kgID)}&agentId=${agent}`
  }
  return `/api/v2/users/${encodeURIComponent(target.userId)}/agent/apps/${encodeURIComponent(target.projectDir)}/domains${suffix}?kg=${encodeURIComponent(target.kgID)}`
}

export function appDomainsQueryKey(target: AppDomainTarget) {
  if (target.kind === "artifact") {
    return [
      "app-domains",
      "artifact",
      target.userId,
      target.kgID,
      normalizedArtifactAgentId(target.agentId),
      target.artifactId,
    ] as const
  }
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
  request:
    | { subdomain: string }
    | { hostname: string; acceptExtraCharge?: boolean }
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

/**
 * Applies the required DNS-only CNAME and TXT records in Cloudflare using a
 * one-time caller-supplied API token (never stored by Ditto) and immediately
 * re-verifies the domain.
 */
export function applyCloudflareDomainDNS(
  target: AppDomainTarget,
  domainId: string,
  apiToken: string
): Promise<CloudflareApplyResponse> {
  return fetchDittoAPIOrThrow(
    appDomainsPath(
      target,
      `/${encodeURIComponent(domainId)}/providers/cloudflare/apply`
    ),
    CloudflareApplyResponseSchema,
    {
      method: "POST",
      body: { apiToken },
    }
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

export function validPlatformLabel(label: string): boolean {
  return PLATFORM_LABEL.test(label) && !label.includes("--")
}

/**
 * Turns a project folder/display name into a clean, valid `<slug>.heyditto.app`
 * suggestion, or `""` if the name cannot form a valid 3..63 char label.
 */
export function suggestPlatformLabel(projectName: string): string {
  const slug = projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "")
  return validPlatformLabel(slug) ? slug : ""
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
