// Named compatibility staging lanes on prod-2. Keep in sync with
// STAGING_LANE_COUNT in src/lib/apiBase.ts (this script must stay free of
// Vite-only imports because CI runs it directly with bun).
export const STAGING_LANE_COUNT = 16

/**
 * Compatibility lane reserved for frontend-preview QA, addressed by the `qa`
 * alias. A frontend PR with no `[backend:...]` marker builds against this lane
 * instead of production so the workflow can mint test-account logins on it:
 * previewctl deploys every lane in preview mode, which is what makes the
 * backend's preview-test-account endpoint available. Keep in sync with QA_LANE
 * in src/lib/apiBase.ts, and do not pin unrelated backend branches to it.
 */
export const QA_LANE = 16
/** `[backend:staging]` has always meant this lane; keep the two in agreement. */
export const DEFAULT_STAGING_LANE = 4

export const backendAliases = new Set([
  "prod",
  "production",
  "qa",
  "staging",
  ...Array.from(
    { length: STAGING_LANE_COUNT },
    (_, index) => "staging-" + (index + 1)
  ),
])

export type BackendSelection = {
  kind: "alias" | "branch"
  value: string
  /** True only for the no-marker default, which may fall back to production. */
  implicit?: true
}

/** One unambiguous title marker; preserve case in Git branch names. */
export function parseBackendSelection(title: string): BackendSelection {
  const markers = [...title.matchAll(/\[backend[=:]\s*([^\]]*)\]/gi)]
  if (markers.length > 1) throw new Error("Use only one [backend:...] marker")
  if (!markers.length) {
    if (/\[backend[=:]/i.test(title)) throw new Error("Unclosed backend marker")
    return { kind: "alias", value: "qa", implicit: true }
  }
  const value = markers[0][1].trim()
  if (backendAliases.has(value.toLowerCase())) {
    return { kind: "alias", value: value.toLowerCase() }
  }
  if (!isValidBackendBranch(value))
    throw new Error("Invalid backend branch in PR title")
  return { kind: "branch", value }
}

/**
 * Deliberately narrower than git check-ref-format. The host also validates
 * against refs/heads and resolves to an exact commit before it builds.
 */
export function isValidBackendBranch(value: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value) &&
    !value.includes("..") &&
    !value.includes("//") &&
    value
      .split("/")
      .every(
        (part) =>
          part &&
          !part.startsWith(".") &&
          !part.endsWith(".") &&
          !part.endsWith(".lock")
      )
  )
}

function assertPRNumber(pr: number) {
  if (!Number.isSafeInteger(pr) || pr <= 0) throw new Error("Invalid PR number")
}

export function previewAPIURL(pr: number) {
  assertPRNumber(pr)
  return "https://pr-" + pr + "-api.heyditto.ai"
}

/**
 * Backend-only previews. A backend PR N gets its own lane `be-N` on prod-2 —
 * the same coordinator, snapshot restore and DNS as a frontend-driven `pr-N`
 * preview, minus the Firebase build: QA drives it from the already-published
 * staging frontend with `?apiBase=<api url>` on first load. Keep the hostname
 * shapes in sync with src/lib/apiBase.ts, which must accept them as overrides.
 */
export type PreviewKind = "frontend" | "backend"

export const STAGING_APP_URL = "https://staging-app.heyditto.ai"

export function backendPreviewName(pr: number) {
  assertPRNumber(pr)
  return "be-" + pr
}

export function backendPreviewAPIURL(pr: number) {
  return "https://" + backendPreviewName(pr) + "-api.heyditto.ai"
}

export function backendPreviewShareURL(pr: number) {
  return "https://" + backendPreviewName(pr) + "-share.heyditto.ai"
}

/**
 * The link QA opens. The query must be on the FIRST navigation: the app reads
 * `?apiBase=` at boot, stores it in localStorage for that origin and talks to
 * that backend until another `?apiBase=` (e.g. `prod`) replaces it. Left
 * unencoded on purpose so the link stays readable in a PR comment; `:` and `/`
 * are legal in a query value and URLSearchParams round-trips them.
 */
export function stagingAppLoginURL(apiURL: string) {
  return STAGING_APP_URL + "/login?apiBase=" + apiURL
}

/** Compatibility lane hostnames; lane 1 keeps the historical unsuffixed name. */
export function laneHost(lane: number, service: "api" | "share") {
  if (!Number.isInteger(lane) || lane < 1 || lane > STAGING_LANE_COUNT) {
    throw new Error("Invalid compatibility staging lane")
  }
  const suffix = lane === 1 ? "" : "-" + lane
  return "staging-" + service + suffix + ".heyditto.ai"
}

/** The compatibility lane an alias resolves to, or null for production. */
export function aliasLane(alias: string): number | null {
  const value = alias.trim().toLowerCase()
  if (value === "prod" || value === "production") return null
  if (value === "qa") return QA_LANE
  if (value === "staging") return DEFAULT_STAGING_LANE
  const lane = /^staging-([0-9]+)$/.exec(value)
  if (!lane) throw new Error("Unknown backend alias " + alias)
  return Number(lane[1])
}

export function aliasAPIURL(alias: string): string {
  const lane = aliasLane(alias)
  return lane === null
    ? "https://api.heyditto.ai"
    : "https://" + laneHost(lane, "api")
}

/**
 * Whether this backend can mint preview test accounts. Every previewctl-managed
 * runtime (PR previews and compatibility lanes alike) runs in preview mode and
 * exposes the provisioning endpoint; production refuses the reserved email
 * domain outright, so a production preview never gets logins.
 */
export function mintsTestAccounts(selection: BackendSelection): boolean {
  return selection.kind === "branch" || aliasLane(selection.value) !== null
}

export interface LaneHealth {
  ready: boolean
  /** Backend commit the lane is serving, when its share service reports one. */
  commit?: string
  detail: string
}

interface HealthPayload {
  serving?: boolean
  status?: string
  build?: { commit?: string }
}

async function laneHealthPayload(
  host: string,
  fetchImpl: typeof fetch
): Promise<HealthPayload> {
  const response = await fetchImpl("https://" + host + "/health", {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(host + " returned " + response.status)
  // An undeployed lane still resolves: DNS and TLS exist, and the edge answers
  // 200 with an empty body. Only a parsed, serving payload counts as ready.
  const body = await response.text()
  if (!body.trim()) throw new Error(host + " is not serving a backend")
  return JSON.parse(body) as HealthPayload
}

/** Probe a compatibility lane over HTTPS; no host SSH access required. */
export async function probeLane(
  lane: number,
  fetchImpl: typeof fetch = fetch
): Promise<LaneHealth> {
  try {
    const api = await laneHealthPayload(laneHost(lane, "api"), fetchImpl)
    if (api.serving !== true) {
      return { ready: false, detail: laneHost(lane, "api") + " is not serving" }
    }
    let commit: string | undefined
    try {
      const share = await laneHealthPayload(laneHost(lane, "share"), fetchImpl)
      commit = share.build?.commit
    } catch {
      // Provenance is a nicety; a healthy API is what QA actually needs.
    }
    return {
      ready: true,
      commit,
      detail: "staging-" + lane + " serving" + (commit ? " " + commit : ""),
    }
  } catch (error) {
    return {
      ready: false,
      detail: error instanceof Error ? error.message : String(error),
    }
  }
}

// ---------------------------------------------------------------------------
// Lifecycle sweep (preview-sweep.yml → previewctl action "sweep")
// ---------------------------------------------------------------------------

export const SWEEP_DEFAULT_TTL_DAYS = 14
export const SWEEP_DEFAULT_MAX_DESTROY = 10

export interface SweepRequest {
  action: "sweep"
  /** Open PR numbers per preview prefix; null = unknown, leave that prefix alone. */
  open: { pr: number[] | null; be: number[] | null }
  dry_run: boolean
  ttl_days: number
  max_destroy: number
}

function parseNumberList(
  raw: string | undefined,
  name: string
): number[] | null {
  if (raw === undefined || raw === "") throw new Error(name + " is required")
  if (raw === "null") return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(name + " must be a JSON array of PR numbers")
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some((n) => typeof n !== "number" || !Number.isInteger(n) || n <= 0)
  )
    throw new Error(name + " must be a JSON array of positive integers")
  return parsed as number[]
}

function parseBoundedInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw === "") return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(name + " must be an integer between " + min + " and " + max)
  return value
}

/**
 * Build the coordinator request from the workflow environment. The frontend
 * open-PR list is mandatory (a sweep that does not know which pr-N previews are
 * live must not run); the backend list may be "null" when no token can read
 * ditto-assistant/backend, in which case be-N previews are only TTL-swept.
 */
export function buildSweepRequest(
  env: Record<string, string | undefined>
): SweepRequest {
  const pr = parseNumberList(env.SWEEP_OPEN_PRS, "SWEEP_OPEN_PRS")
  if (pr === null)
    throw new Error("SWEEP_OPEN_PRS must list the open ditto-app PRs")
  const be =
    env.SWEEP_OPEN_BACKEND_PRS === undefined ||
    env.SWEEP_OPEN_BACKEND_PRS === ""
      ? null
      : parseNumberList(env.SWEEP_OPEN_BACKEND_PRS, "SWEEP_OPEN_BACKEND_PRS")
  const dryRaw = env.SWEEP_DRY_RUN ?? "true"
  if (dryRaw !== "true" && dryRaw !== "false")
    throw new Error("SWEEP_DRY_RUN (dry_run) must be true or false")
  return {
    action: "sweep",
    open: { pr, be },
    dry_run: dryRaw === "true",
    ttl_days: parseBoundedInt(
      env.SWEEP_TTL_DAYS,
      "ttl_days",
      SWEEP_DEFAULT_TTL_DAYS,
      1,
      90
    ),
    max_destroy: parseBoundedInt(
      env.SWEEP_MAX_DESTROY,
      "max_destroy",
      SWEEP_DEFAULT_MAX_DESTROY,
      1,
      50
    ),
  }
}

export interface SweepEntry {
  name: string
  reason: string
  age_days?: number | null
  sha?: string
  error?: string
}

export interface SweepResult {
  status?: string
  dry_run: boolean
  planned: SweepEntry[]
  destroyed: SweepEntry[]
  failed: SweepEntry[]
  attention: SweepEntry[]
  orphan_databases: string[]
  over_limit: boolean
  disk_free_after?: number
  disk_min_free?: number
  [key: string]: unknown
}

function gib(bytes: number | undefined): string {
  return bytes === undefined ? "?" : String(Math.floor(bytes / 1024 ** 3))
}

function line(entry: SweepEntry): string {
  const age =
    entry.age_days === null || entry.age_days === undefined
      ? ""
      : ", " + entry.age_days + "d"
  const sha = entry.sha ? " " + entry.sha : ""
  const error = entry.error ? " — " + entry.error : ""
  return (
    "- `" + entry.name + "`" + sha + " (" + entry.reason + age + ")" + error
  )
}

/** Markdown for the job summary; ok=false when a retirement failed or the plan exceeded max_destroy. */
export function describeSweep(result: SweepResult): {
  ok: boolean
  text: string
} {
  const mode = result.dry_run ? "dry run" : "live"
  const parts = [
    "### Preview lifecycle sweep (" + mode + ")",
    result.disk_free_after !== undefined
      ? gib(result.disk_free_after) +
        " GiB free after the sweep (deploys refuse below " +
        gib(result.disk_min_free) +
        " GiB)."
      : "",
    result.over_limit
      ? "**Refused:** the plan exceeds max_destroy; inspect the list and rerun with a higher limit if it is right."
      : "",
    "**" +
      (result.dry_run ? "Would retire" : "Retired") +
      ":** " +
      (result.dry_run ? result.planned : result.destroyed).length,
    ...(result.dry_run ? result.planned : result.destroyed).map(line),
    result.failed.length ? "**Failed:** " + result.failed.length : "",
    ...result.failed.map(line),
    result.attention.length
      ? "**Needs attention (not touched):** " + result.attention.length
      : "",
    ...result.attention.map(line),
    result.orphan_databases.length
      ? "**Databases no state references (not touched):** " +
        result.orphan_databases.map((d) => "`" + d + "`").join(", ")
      : "",
  ]
  return {
    ok: result.failed.length === 0 && !result.over_limit,
    text: parts.filter(Boolean).join("\n"),
  }
}
