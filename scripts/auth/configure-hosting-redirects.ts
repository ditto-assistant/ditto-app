import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { randomUUID } from "node:crypto"

export const AUTH_CONSENT_HEALTH_URL = "https://auth.heyditto.ai/auth/health"
export type AuthHealthFetch = (
  url: string,
  init: RequestInit
) => Promise<Response>
export const AUTH_CONSENT_REDIRECTS = [
  {
    source: "/oauth/consent",
    destination: "https://auth.heyditto.ai/oauth/consent",
    type: 302,
  },
  {
    source: "/apps/consent/:id",
    destination: "https://auth.heyditto.ai/apps/consent/:id",
    type: 302,
  },
] as const

export function productionConsentEnabled(
  environment: Record<string, string | undefined>
): boolean {
  if (environment.AUTH_CONSENT_ENABLED !== "true") return false
  if (environment.GITHUB_REF !== "refs/heads/main")
    throw new Error(
      "Auth Hosting redirects require the production main workflow"
    )
  return true
}

/** This changes only the production workflow's disposable config, never previews. */
export async function productionConsentConfig(
  original: string,
  enabled: boolean,
  fetchHealth: AuthHealthFetch = fetch
): Promise<string> {
  if (!enabled) return original
  const config = JSON.parse(original) as Record<string, unknown>
  const hosting = config.hosting as Record<string, unknown> | undefined
  if (!hosting || typeof hosting !== "object" || Array.isArray(hosting))
    throw new Error("Expected a single Firebase Hosting site")
  const existing = hosting.redirects ?? []
  if (!Array.isArray(existing)) throw new Error("Invalid Hosting redirects")
  const managedSources = new Set<string>(
    AUTH_CONSENT_REDIRECTS.map((rule) => rule.source)
  )
  for (const rule of existing) {
    if (!rule || typeof rule !== "object")
      throw new Error("Invalid Hosting redirect rule")
    const managed = AUTH_CONSENT_REDIRECTS.find(
      (candidate) => candidate.source === rule.source
    )
    if (
      managed &&
      (rule.destination !== managed.destination || rule.type !== managed.type)
    )
      throw new Error("A conflicting legacy auth redirect already exists")
  }
  const response = await fetchHealth(AUTH_CONSENT_HEALTH_URL, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status !== 200)
    throw new Error("Auth service is not healthy; Hosting config is unchanged")
  const health = (await response.json()) as {
    service?: string
    rendering?: string
  }
  if (health.service !== "ditto-auth" || health.rendering !== "solid-2-ssr")
    throw new Error(
      "Auth health identity did not match; Hosting config is unchanged"
    )
  hosting.redirects = [
    ...AUTH_CONSENT_REDIRECTS,
    ...existing.filter((rule) => !managedSources.has(rule.source)),
  ]
  return JSON.stringify(config, null, 2) + "\n"
}

/**
 * Replaces the config in one step, so a deploy never reads half a file. If
 * writing or renaming fails, the config is untouched and this call's own
 * temporary file is removed.
 */
export function replaceConfigFile(
  configPath: string,
  contents: string,
  files = { writeFileSync, renameSync }
): void {
  const temporary = configPath + ".auth-consent-" + randomUUID()
  try {
    files.writeFileSync(temporary, contents, { flag: "wx" })
    files.renameSync(temporary, configPath)
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch {
      // The first failure is the one worth reporting.
    }
    throw error
  }
}

if (import.meta.main) {
  const enabled = productionConsentEnabled(process.env)
  if (!enabled) {
    console.log("Auth consent redirects disabled; Hosting config unchanged.")
  } else {
    const configPath = resolve(process.argv[2] || "firebase.json")
    const original = readFileSync(configPath, "utf8")
    const generated = await productionConsentConfig(original, true)
    replaceConfigFile(configPath, generated)
    console.log(
      "Healthy auth service verified; enabled two temporary production consent redirects."
    )
  }
}
