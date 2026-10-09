// The widest `staging-N` name this script will still parse. It deliberately
// exceeds src/lib/apiBase.ts's STAGING_LANE_COUNT of 1: lanes 2..16 are
// decommissioned and `aliasLane` refuses to build against one, but an operator
// retiring a lingering lane must still be able to name it, whereas the app must
// never offer a host that no longer resolves. Track previewctl's
// MAX_STAGING_LANES, not the app. (This script must stay free of Vite-only
// imports because CI runs it directly with bun.)
export const STAGING_LANE_COUNT = 16

/**
 * Compatibility lane used for frontend-preview QA, addressed by the `qa` alias.
 * A frontend PR with no `[backend:...]` marker builds against this lane instead
 * of production so the workflow can mint test-account logins on it: previewctl
 * deploys every lane in preview mode, which is what makes the backend's
 * preview-test-account endpoint available. This is lane 1, the canonical
 * `staging-api.heyditto.ai` the backend's own staging deploys default to. Keep
 * in sync with QA_LANE in src/lib/apiBase.ts.
 */
export const QA_LANE = 1
/**
 * `[backend:staging]` resolves to the same lane as `qa`. It used to mean lane 4,
 * so a bare `staging` marker quietly built against `staging-api-4` while the
 * backend's own staging deploys, and every unpinned preview, were on
 * `staging-api` — a name trap with no upside. Lane 4 no longer exists to
 * address deliberately: only the QA lane survives.
 */
export const DEFAULT_STAGING_LANE = QA_LANE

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
  /** Reuse an already deployed backend revision without restoring its database. */
  sha?: string
}

/** One unambiguous title marker; preserve case in Git branch names. */
export function parseBackendSelection(title: string): BackendSelection {
  const pins = [...title.matchAll(/\[backend-sha[=:]\s*([^\]]*)\]/gi)]
  if (pins.length > 1) throw new Error("Use only one [backend-sha:...] marker")
  const sha = pins[0]?.[1].trim()
  if (sha !== undefined && !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Backend revision must be a full lowercase commit SHA")
  if ([...title.matchAll(/\[backend-sha[=:]/gi)].length > pins.length)
    throw new Error("Unclosed backend revision marker")
  const markers = [...title.matchAll(/\[backend[=:]\s*([^\]]*)\]/gi)]
  if (markers.length > 1) throw new Error("Use only one [backend:...] marker")
  if (!markers.length) {
    if (sha)
      throw new Error("Backend revision requires an explicit branch marker")
    if (/\[backend[=:]/i.test(title)) throw new Error("Unclosed backend marker")
    return { kind: "alias", value: "qa", implicit: true }
  }
  const value = markers[0][1].trim()
  if (backendAliases.has(value.toLowerCase())) {
    if (sha) throw new Error("Backend revision reuse requires a branch preview")
    return { kind: "alias", value: value.toLowerCase() }
  }
  if (!isValidBackendBranch(value))
    throw new Error("Invalid backend branch in PR title")
  return { kind: "branch", value, ...(sha ? { sha } : {}) }
}

/** Invalid revision-file shapes must fail before a backend is selected. */
export function parseFrontendBackendRevisions(
  text: string
): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error("Invalid JSON in .github/preview-backend-revisions.json")
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(
      ".github/preview-backend-revisions.json must contain a JSON object"
    )
  return parsed as Record<string, unknown>
}

/** Preview-only pins preserve a manual-QA database across frontend changes. */
export function pinFrontendBackend(
  selection: BackendSelection,
  pr: number,
  revisions: Record<string, unknown>,
  action = "deploy"
): BackendSelection {
  if (action === "destroy") return selection
  const pin = revisions[String(pr)]
  if (pin === undefined) return selection
  if (
    !pin ||
    typeof pin !== "object" ||
    !("branch" in pin) ||
    !("sha" in pin) ||
    selection.kind !== "branch" ||
    pin.branch !== selection.value ||
    typeof pin.sha !== "string" ||
    !/^[a-f0-9]{40}$/.test(pin.sha) ||
    (selection.sha && selection.sha !== pin.sha)
  )
    throw new Error("Invalid or conflicting PR backend revision pin")
  return { ...selection, sha: pin.sha }
}

/** A pinned UI-only refresh must never provision or restore a backend. */
export function frontendBackendAction(
  action: string,
  selection: BackendSelection
) {
  return action === "deploy" && selection.sha ? "status" : action
}

export function verifyPinnedBackend(
  selection: BackendSelection,
  manifest: { sha?: string; branch?: string }
) {
  if (
    selection.sha &&
    (manifest.sha !== selection.sha || manifest.branch !== selection.value)
  )
    throw new Error(
      "The pinned backend revision is not deployed; refusing to reset the preview database"
    )
}

/**
 * Which production data a branch preview's database starts from. Previews
 * default to `trimmed`: a clone of the production snapshot reduced to the
 * allowlisted tester accounts (every @omniaura.ai user plus the addresses
 * listed in Backroom) and all of their data, which keeps ordinary users' data
 * off staging hosts and makes provisioning faster. `[db:full]` (or
 * `[database:full]`) in the PR title opts into the complete production clone
 * — legitimate for rehearsing migrations against real data, so it stays
 * available. Compatibility lanes (`staging-api*.heyditto.ai`) always keep the
 * full clone regardless of this marker.
 */
export type DatabaseMode = "trimmed" | "full"

const DATABASE_MARKER = /\[(?:db|database)[=:]\s*([^\]]*)\]/gi

export function parseDatabaseSelection(title: string): DatabaseMode {
  const markers = [...title.matchAll(DATABASE_MARKER)]
  if (markers.length > 1) throw new Error("Use only one [db:...] marker")
  if (!markers.length) {
    if (/\[(?:db|database)[=:]/i.test(title))
      throw new Error("Unclosed database marker")
    return "trimmed"
  }
  const value = markers[0][1].trim().toLowerCase()
  if (value === "full") return "full"
  if (value === "trimmed" || value === "testers" || value === "allowlist")
    return "trimmed"
  throw new Error("Invalid database marker in PR title (use [db:full])")
}

/** Human wording for summaries and the sticky test-account comment. */
export function describeDatabaseMode(mode: DatabaseMode): string {
  return mode === "full"
    ? "full production clone"
    : "trimmed to allowlisted testers (add [db:full] to the PR title for a full clone)"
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
export type PreviewKind = "frontend" | "backend" | "backroom"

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
 * Backroom-only previews. A Backroom PR N gets its own lane `br-N` on prod-2
 * (backend `main` unless the Backroom PR title pins `[backend:<branch>]`) and
 * that PR's immutable Cloudflare Worker version is routed at
 * `https://br-N-backroom.heyditto.ai`. Sign-in happens on the Backroom login
 * page itself with `br<N>-*` test accounts, so no ditto-app frontend is linked.
 */
export function backroomPreviewName(pr: number) {
  assertPRNumber(pr)
  return "br-" + pr
}

export function backroomPreviewAPIURL(pr: number) {
  return "https://" + backroomPreviewName(pr) + "-api.heyditto.ai"
}

export function backroomPreviewShareURL(pr: number) {
  return "https://" + backroomPreviewName(pr) + "-share.heyditto.ai"
}

export function backroomPreviewOrigin(pr: number) {
  return "https://" + backroomPreviewName(pr) + "-backroom.heyditto.ai"
}

export function backroomPreviewLoginURL(pr: number) {
  return backroomPreviewOrigin(pr) + "/login"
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
  // `staging-N` names still parse, because an operator may need to name an old
  // lane while retiring it, but a preview may not build against one: lanes
  // 2..16 are decommissioned, previewctl refuses to deploy them and their DNS
  // records are gone. Fail here with the alternatives rather than publishing a
  // preview pinned to a hostname that no longer resolves.
  if (Number(lane[1]) !== QA_LANE) {
    throw new Error(
      "Compatibility lane " +
        lane[1] +
        " is decommissioned. Use [backend:qa] for shared QA, " +
        "[backend:<branch>] for an isolated preview backend, " +
        "or [backend:prod] for production."
    )
  }
  return QA_LANE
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
      return {
        ready: false,
        detail: laneHost(lane, "api") + " is not serving",
      }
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
