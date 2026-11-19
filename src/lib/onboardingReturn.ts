// Bring a same-tab OAuth round trip back to onboarding.
//
// Most connect flows open a popup and report back to this tab, so onboarding
// never leaves the screen. The chat-connector OAuth (Slack history sync) is the
// exception: it navigates THIS tab to the provider and lands on
// `/connect/oauth/:provider`, which normally finishes in Settings → Apps. When
// that trip started inside onboarding, the person should land back on the step
// they were on, not in Settings with setup silently abandoned: the
// `/onboarding` route, or Ditto's chat (`/`) for conversational onboarding,
// which never sends anyone to Settings (DITTO-2778).
//
// Tab-scoped (sessionStorage) and short-lived, so a trip started in Settings
// an hour later can never be hijacked back into onboarding.

const KEY = "ditto.onboarding.return"
const TTL_MS = 15 * 60_000

type Stored = { path: string; at: number }

function isOnboardingPath(path: string): boolean {
  return (
    path === "/" || path === "/onboarding" || path.startsWith("/onboarding?")
  )
}

export function setOnboardingReturn(path: string): void {
  if (!isOnboardingPath(path)) return
  try {
    const value: Stored = { path, at: Date.now() }
    sessionStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    // Storage unavailable: the callback falls back to Settings → Apps.
  }
}

export function clearOnboardingReturn(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}

/** Reads AND clears the return path; "" when none is pending. */
export function takeOnboardingReturn(now = Date.now()): string {
  try {
    const raw = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    if (!raw) return ""
    const value = JSON.parse(raw) as Partial<Stored>
    if (
      typeof value.path !== "string" ||
      typeof value.at !== "number" ||
      now - value.at > TTL_MS ||
      !isOnboardingPath(value.path)
    ) {
      return ""
    }
    return value.path
  } catch {
    return ""
  }
}
