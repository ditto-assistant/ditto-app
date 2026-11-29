export type BackendSelection = {
  kind: "alias" | "branch" | "preview"
  value: string
}

/** One unambiguous title marker; preserve case in Git branch names. */
export function parseBackendSelection(title: string): BackendSelection {
  const markers = [...title.matchAll(/\[backend[=:]\s*([^\]]*)\]/gi)]
  if (markers.length > 1) throw new Error("Use only one [backend:...] marker")
  if (!markers.length) {
    if (/\[backend[=:]/i.test(title)) throw new Error("Unclosed backend marker")
    return { kind: "alias", value: "prod" }
  }
  const value = markers[0][1].trim()
  if (/^preview\/pr-[1-9][0-9]{0,7}$/.test(value)) {
    return { kind: "preview", value }
  }
  if (value.startsWith("preview/"))
    throw new Error(
      "Use [backend:preview/pr-N] to share an existing frontend preview"
    )
  const alias = value.toLowerCase()
  if (alias === "prod" || alias === "production") {
    return { kind: "alias", value: "prod" }
  }
  if (/^(qa|staging(-[0-9]+)?)$/.test(alias)) {
    throw new Error(
      "Shared staging is retired. Omit the marker for production, or use " +
        "[backend:<branch>] to provision an isolated backend."
    )
  }
  if (!isValidBackendBranch(value))
    throw new Error("Invalid backend branch in PR title")
  return { kind: "branch", value }
}

/** Database provenance reported by the coordinator, not a title selection. */
export type DatabaseMode = "trimmed" | "synthetic" | "full"

export function isTesterDatabaseScope(scope: unknown): boolean {
  return scope === "trimmed" || scope === "synthetic"
}

/** Stale database markers are inert, including malformed or duplicate ones. */
export function ignoredDatabaseMarkerNote(title: string): string | null {
  return /\[(?:db|database)[=:]/i.test(title)
    ? "Database title markers are ignored. Named PR previews always use trimmed tester data, and the summary reports the database each backend actually has."
    : null
}

/** Human wording for summaries and the sticky test-account comment. */
export function describeDatabaseMode(mode: string): string {
  if (mode === "full")
    return "full production clone (real user data); it predates the DITTO-2772 trim, and only a redeploy under the tester-only coordinator replaces it"
  if (mode === "full-fallback")
    return "full production clone from a legacy coordinator fallback; reinstall the coordinator and recreate this preview"
  if (mode === "trimmed") return "trimmed to allowlisted testers"
  if (mode === "synthetic")
    return "synthetic tester data with no imported production records"
  return "unknown coordinator provenance (" + mode + ")"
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
