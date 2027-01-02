/**
 * Flag registry adapters for the feature-flag audit (`qa`'s `flagAudit`).
 *
 * Each adapter turns a flag system's configuration into one snapshot shape:
 *
 *   { source, fetchedAt, flags: [{ key, known, enabled, rolloutPct, ga }] }
 *
 * - `enabled`: the flag is on by default (its global switch).
 * - `rolloutPct`: the share of users the global configuration reaches, 0 to
 *   100, or null when the configuration cannot be reduced to one number
 *   (targeting rules, experiments).
 * - `ga`: every user gets the flag. The audit treats anything else as beta.
 *
 * Adapters:
 * - `ditto`: Ditto's backend, `GET /api/v5/features/rollout?keys=` with the
 *   signed-in user's token (DITTO_TOKEN, DITTO_API_BASE; the same env the
 *   ditto voice provider reads). Global configuration only, no overrides.
 * - `growthbook`: a repository's committed GrowthBook features JSON (an SDK
 *   payload `{features: {...}}` or the bare features map).
 * - `launchdarkly`: interface only. See `launchDarklyRegistry`.
 */
import { readFileSync } from "node:fs"

export type FlagSource = "ditto" | "growthbook" | "launchdarkly"
export const FLAG_SOURCES: readonly FlagSource[] = [
  "ditto",
  "growthbook",
  "launchdarkly",
]

export interface FlagRegistryEntry {
  key: string
  known: boolean
  enabled: boolean
  rolloutPct: number | null
  ga: boolean
}

export interface FlagRegistrySnapshot {
  source: FlagSource
  fetchedAt: string
  flags: FlagRegistryEntry[]
}

export class FlagRegistryError extends Error {}

/** The manifest's `flags` block, normalized. An array is shorthand for `{used}`. */
export interface ManifestFlags {
  declared: boolean
  used: string[]
  registry: {
    source: FlagSource
    file?: string
    project?: string
    environment?: string
  }
  overrides: { key: string; reason: string; by?: string }[]
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export const FLAG_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/

export function manifestFlags(manifest: unknown): ManifestFlags {
  const raw = isObject(manifest) ? manifest.flags : undefined
  const block = Array.isArray(raw)
    ? { used: raw }
    : isObject(raw)
      ? raw
      : undefined
  const used = Array.isArray(block?.used)
    ? block.used.filter((k): k is string => typeof k === "string")
    : []
  const reg = isObject(block?.registry) ? block.registry : {}
  const source = FLAG_SOURCES.includes(reg.source as FlagSource)
    ? (reg.source as FlagSource)
    : "ditto"
  const overrides = Array.isArray(block?.overrides)
    ? block.overrides.filter(isObject).flatMap((o) =>
        typeof o.key === "string" && typeof o.reason === "string"
          ? [
              {
                key: o.key,
                reason: o.reason,
                ...(typeof o.by === "string" ? { by: o.by } : {}),
              },
            ]
          : []
      )
    : []
  return {
    declared: block !== undefined,
    used: [...new Set(used)],
    registry: {
      source,
      ...(typeof reg.file === "string" ? { file: reg.file } : {}),
      ...(typeof reg.project === "string" ? { project: reg.project } : {}),
      ...(typeof reg.environment === "string"
        ? { environment: reg.environment }
        : {}),
    },
    overrides,
  }
}

/** Structural checks for video.json's `flags` (manifest-patch validation). */
export function flagsErrors(raw: unknown): string[] {
  if (raw === undefined) return []
  const errors: string[] = []
  const keys = (v: unknown, at: string) => {
    if (!Array.isArray(v))
      return errors.push(`${at} must be an array of flag keys`)
    v.forEach((k, i) => {
      if (typeof k !== "string" || !FLAG_KEY.test(k))
        errors.push(`${at}/${i} must be a flag key`)
    })
  }
  if (Array.isArray(raw)) {
    keys(raw, "/flags")
    return errors
  }
  if (!isObject(raw))
    return [
      "/flags must be an array of flag keys or {used, registry?, overrides?}",
    ]
  keys(raw.used ?? [], "/flags/used")
  if (raw.registry !== undefined) {
    const r = raw.registry
    if (!isObject(r) || !FLAG_SOURCES.includes(r.source as FlagSource))
      errors.push(
        `/flags/registry/source must be one of ${FLAG_SOURCES.join(", ")}`
      )
    else if (
      r.file !== undefined &&
      (typeof r.file !== "string" || !relativeRepoFile(r.file))
    )
      errors.push(
        "/flags/registry/file must be a relative path inside the repository"
      )
  }
  if (raw.overrides !== undefined) {
    if (!Array.isArray(raw.overrides))
      errors.push("/flags/overrides must be an array")
    else
      raw.overrides.forEach((o, i) => {
        if (!isObject(o) || typeof o.key !== "string" || !FLAG_KEY.test(o.key))
          errors.push(`/flags/overrides/${i}/key must be a flag key`)
        else if (typeof o.reason !== "string" || o.reason.trim().length < 3)
          errors.push(`/flags/overrides/${i}/reason must explain the override`)
      })
  }
  return errors
}

/** "C:file" on Windows: a file in whatever folder that drive has open. */
export const DRIVE = /^[a-z]:/i

export function relativeRepoFile(v: string): boolean {
  return (
    v.length > 0 &&
    !v.startsWith("/") &&
    !DRIVE.test(v) &&
    !v.includes("\\") &&
    !v.split("/").includes("..")
  )
}

// ---------------------------------------------------------------- ditto

export interface DittoRegistryOptions {
  apiBase: string
  token: string
  fetchImpl?: typeof fetch
  now?: () => Date
}

/** Ditto's own flags: the backend's read-only rollout endpoint. */
export async function dittoRegistry(
  keys: string[],
  o: DittoRegistryOptions
): Promise<FlagRegistrySnapshot> {
  const now = o.now ?? (() => new Date())
  const flags: FlagRegistryEntry[] = []
  for (let i = 0; i < keys.length; i += 50) {
    const url = new URL("/api/v5/features/rollout", o.apiBase)
    url.searchParams.set("keys", keys.slice(i, i + 50).join(","))
    let res: Response
    try {
      res = await (o.fetchImpl ?? fetch)(url, {
        headers: {
          Authorization: `Bearer ${o.token}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new FlagRegistryError(
        "could not reach the Ditto API for the flag registry"
      )
    }
    if (!res.ok)
      throw new FlagRegistryError(
        `the Ditto flag registry answered HTTP ${res.status}`
      )
    const body = (await res.json().catch(() => null)) as {
      flags?: unknown
    } | null
    if (!body || !Array.isArray(body.flags))
      throw new FlagRegistryError("the Ditto flag registry sent no flags")
    for (const f of body.flags) {
      if (!isObject(f) || typeof f.key !== "string") continue
      const pct =
        typeof f.rolloutPct === "number"
          ? Math.min(100, Math.max(0, f.rolloutPct))
          : null
      flags.push({
        key: f.key,
        known: f.known !== false,
        enabled: f.enabled === true,
        rolloutPct: pct,
        ga:
          typeof f.ga === "boolean" ? f.ga : f.enabled === true && pct === 100,
      })
    }
  }
  return { source: "ditto", fetchedAt: now().toISOString(), flags }
}

// ---------------------------------------------------------------- growthbook

interface GBRule {
  condition?: unknown
  force?: unknown
  coverage?: unknown
  variations?: unknown
}

/**
 * One GrowthBook feature's reach. Rules run in order and the first match
 * wins. A rule matches everyone only without a condition and at full
 * coverage; any rule that can serve a falsy value, or a falsy default that a
 * partial rule falls through to, means someone does not get the feature.
 */
export function growthBookEntry(
  key: string,
  feature: unknown
): FlagRegistryEntry {
  if (!isObject(feature))
    return { key, known: false, enabled: false, rolloutPct: 0, ga: false }
  const enabled = !!feature.defaultValue
  const rules: GBRule[] = Array.isArray(feature.rules)
    ? feature.rules.filter(isObject)
    : []
  const values = (r: GBRule): unknown[] =>
    "force" in r ? [r.force] : Array.isArray(r.variations) ? r.variations : []
  const everyone = (r: GBRule) =>
    (r.condition === undefined ||
      (isObject(r.condition) && Object.keys(r.condition).length === 0)) &&
    (typeof r.coverage !== "number" || r.coverage >= 1) &&
    "force" in r
  let someoneOff = false
  for (const r of rules) {
    const vs = values(r)
    if (vs.length === 0) continue
    if (vs.some((v) => !v)) someoneOff = true
    if (everyone(r)) {
      const ga = !someoneOff && !!r.force
      return {
        key,
        known: true,
        enabled,
        rolloutPct: ga ? 100 : r.force ? null : 0,
        ga,
      }
    }
  }
  if (!enabled) someoneOff = true
  const ga = !someoneOff
  let rolloutPct: number | null = ga ? 100 : null
  if (!ga && !enabled) {
    const truthy = rules.filter((r) => values(r).some((v) => !!v))
    const first = truthy[0]
    if (!first) rolloutPct = 0
    else if (
      truthy.length === 1 &&
      first.condition === undefined &&
      "force" in first &&
      typeof first.coverage === "number"
    )
      rolloutPct = Math.round(Math.max(0, Math.min(1, first.coverage)) * 100)
  }
  return { key, known: true, enabled, rolloutPct, ga }
}

/** GrowthBook: the repository's committed features JSON. */
export function growthBookRegistry(
  file: string,
  keys: string[],
  now = () => new Date()
): FlagRegistrySnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    throw new FlagRegistryError(
      "the GrowthBook features file is missing or not JSON"
    )
  }
  const features =
    isObject(parsed) && isObject(parsed.features) ? parsed.features : parsed
  if (!isObject(features))
    throw new FlagRegistryError(
      "the GrowthBook features file has no features map"
    )
  const wanted = keys.length ? keys : Object.keys(features)
  return {
    source: "growthbook",
    fetchedAt: now().toISOString(),
    flags: wanted.map((key) =>
      growthBookEntry(
        key,
        Object.hasOwn(features, key) ? features[key] : undefined
      )
    ),
  }
}

// ---------------------------------------------------------------- launchdarkly

export interface LaunchDarklyRegistryOptions {
  /** LaunchDarkly project key. */
  project: string
  /** Environment key, e.g. "production". */
  environment: string
  /** A read-only REST API access token. Never written to a manifest or log. */
  apiKey?: string
}

/**
 * LaunchDarkly: interface only, no network implementation yet.
 *
 * An implementation reads `GET https://app.launchdarkly.com/api/v2/flags/{project}/{key}?env={environment}`
 * with `Authorization: <apiKey>`, then maps `environments[env]`:
 * - `on: false` -> `enabled: false`, `rolloutPct: 0` (everyone gets `offVariation`),
 *   GA only when that variation is truthy;
 * - `on: true` with no `targets`, `contextTargets` or `rules`, and a
 *   `fallthrough.variation` (or a `fallthrough.rollout` whose every weighted
 *   variation) that is truthy -> GA, `rolloutPct: 100`;
 * - a `fallthrough.rollout` -> `rolloutPct` = the summed weight (per 100 000) of
 *   truthy variations / 1000; targets or rules -> `rolloutPct: null`, not GA.
 */
export async function launchDarklyRegistry(
  _keys: string[],
  o: LaunchDarklyRegistryOptions
): Promise<FlagRegistrySnapshot> {
  throw new FlagRegistryError(
    o.apiKey
      ? "the LaunchDarkly adapter is an interface stub; it has no network implementation yet"
      : "the LaunchDarkly adapter needs a read-only API key, and has no network implementation yet"
  )
}
