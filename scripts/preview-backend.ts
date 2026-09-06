// Named compatibility staging lanes on prod-2. Keep in sync with
// STAGING_LANE_COUNT in src/lib/apiBase.ts (this script must stay free of
// Vite-only imports because CI runs it directly with bun).
export const STAGING_LANE_COUNT = 16

export const backendAliases = new Set([
  "prod",
  "production",
  "staging",
  ...Array.from(
    { length: STAGING_LANE_COUNT },
    (_, index) => "staging-" + (index + 1)
  ),
])

export type BackendSelection =
  | { kind: "alias"; value: string }
  | { kind: "branch"; value: string }

/** One unambiguous title marker; preserve case in Git branch names. */
export function parseBackendSelection(title: string): BackendSelection {
  const markers = [...title.matchAll(/\[backend[=:]\s*([^\]]*)\]/gi)]
  if (markers.length > 1) throw new Error("Use only one [backend:...] marker")
  if (!markers.length) {
    if (/\[backend[=:]/i.test(title)) throw new Error("Unclosed backend marker")
    return { kind: "alias", value: "prod" }
  }
  const value = markers[0][1].trim()
  if (backendAliases.has(value.toLowerCase())) {
    return { kind: "alias", value: value.toLowerCase() }
  }
  // Deliberately narrower than git check-ref-format. The host also validates
  // against refs/heads and resolves to an exact commit before it builds.
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value) ||
    value.includes("..") ||
    value.includes("//") ||
    value
      .split("/")
      .some(
        (part) =>
          !part ||
          part.startsWith(".") ||
          part.endsWith(".") ||
          part.endsWith(".lock")
      )
  )
    throw new Error("Invalid backend branch in PR title")
  return { kind: "branch", value }
}

export function previewAPIURL(pr: number) {
  if (!Number.isSafeInteger(pr) || pr <= 0) throw new Error("Invalid PR number")
  return "https://pr-" + pr + "-api.heyditto.ai"
}
