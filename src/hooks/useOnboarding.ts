import { Accessor, createEffect, createMemo, createSignal } from "solid-js"
import { updateUserPreferences } from "@/api/userPreferences"
import { track } from "@/lib/analytics"

/** Per-user localStorage key so onboarding state doesn't leak across accounts. */
function dismissKey(userId: string | undefined) {
  const prefix = userId ? `ditto-onboarding:${userId}` : "ditto-onboarding"
  return `${prefix}:dismissed`
}

function readBool(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true"
  } catch {
    return false
  }
}

function writeBool(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "true" : "false")
  } catch {
    // Non-fatal.
  }
}

export type OnboardingDismissSource =
  | "x-button"
  | "get-started"
  | "backdrop"
  | "checkout"

export interface UseOnboardingResult {
  isDismissed: Accessor<boolean>
  dismiss: (source?: OnboardingDismissSource) => void
}

/**
 * Manage first-run onboarding overlay state.
 *
 * Scoped per-user via localStorage and synced with backend so dismissal
 * persists across devices. Pass an accessor for the user's uid and an
 * accessor for the server's onboardingDismissed flag.
 */
export function useOnboarding(
  userId?: Accessor<string | undefined>,
  serverDismissed?: Accessor<boolean | undefined>
): UseOnboardingResult {
  const key = createMemo(() => dismissKey(userId?.()))

  const [isDismissed, setIsDismissed] = createSignal(readBool(key()))

  // Re-sync on uid change so we always read the correct per-user key.
  createEffect(() => {
    setIsDismissed(readBool(key()))
  })

  // Sync with server: if backend reports dismissed (from another device),
  // mirror that locally so the overlay doesn't re-open.
  createEffect(() => {
    if (serverDismissed?.() === true && !isDismissed()) {
      writeBool(key(), true)
      setIsDismissed(true)
    }
  })

  const dismiss = (source: OnboardingDismissSource = "x-button") => {
    writeBool(key(), true)
    setIsDismissed(true)
    track("onboarding_dismissed", { source })
    // Fire and forget; local state is already set above.
    updateUserPreferences({ onboardingDismissed: true }).catch(() => {
      // Non-fatal.
    })
  }

  return { isDismissed, dismiss }
}
