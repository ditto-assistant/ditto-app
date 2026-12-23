import { campaignOfDestination } from "./onboardingIntent"

// pendingRedirect persists a post-login destination across auth flows that LEAVE
// and re-enter the app — specifically the Firebase email-verification / password
// link, which returns the user to a bare `/login` with no `?redirect=` param. The
// in-memory snapshot in Login.tsx covers OAuth (popup/native stay in the same JS
// context); this localStorage stash covers the email-link round-trip so an
// invite-link onboarding ("join {company}") survives account creation by email.
//
// Scope is deliberately narrow: only app-internal paths are stored, never
// `/login` itself (avoids a redirect loop), and entries expire after an hour so a
// long-abandoned intent doesn't hijack an unrelated later sign-in.

const KEY = "ditto.pendingRedirect"
const TTL_MS = 60 * 60 * 1000 // 1 hour

type Stored = { path: string; at: number }

// isSafeRedirect: app-internal absolute paths only (not "//host" protocol-relative
// URLs, not "/login").
function isSafeRedirect(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false
  if (path === "/" || path === "/login" || path.startsWith("/login?")) {
    return false
  }
  return true
}

export function setPendingRedirect(path: string): void {
  try {
    if (!isSafeRedirect(path)) return
    const value: Stored = { path, at: Date.now() }
    // Google redirect returns in this tab. Email links carry their own
    // redirect. A shared fallback is only appropriate for non-campaign links.
    if (campaignOfDestination(path).utm_campaign) {
      sessionStorage.setItem(KEY, JSON.stringify(value))
      return
    }
    localStorage.setItem(KEY, JSON.stringify(value))
    sessionStorage.removeItem(KEY)
  } catch {
    // Storage may be unavailable (private mode / SSR) — degrade silently.
  }
}

export function getPendingRedirect(googleReturn = false): string {
  try {
    const scoped = googleReturn && sessionStorage.getItem(KEY)
    const raw = scoped || localStorage.getItem(KEY)
    if (!raw) return ""
    const value = JSON.parse(raw) as Stored
    if (
      !value ||
      typeof value.path !== "string" ||
      typeof value.at !== "number" ||
      Date.now() - value.at > TTL_MS ||
      !isSafeRedirect(value.path)
    ) {
      const storage = scoped ? sessionStorage : localStorage
      storage.removeItem(KEY)
      return ""
    }
    if (!scoped && campaignOfDestination(value.path).utm_campaign) return ""
    return value.path
  } catch {
    return ""
  }
}

export function clearPendingRedirect(): void {
  try {
    localStorage.removeItem(KEY)
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}
