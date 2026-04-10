import { Accessor, createEffect, createMemo, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { track } from "@/lib/analytics"
import { updateUserPreferences } from "@/api/userPreferences"

/** Credit threshold (USD) below which we suggest upgrading. */
const LOW_CREDITS_THRESHOLD = 1.0

export type OnboardingTooltipId =
  | "send-message"
  | "model-switcher"
  | "settings"
  | "voice-input"
  | "image-upload"
  | "memories"
  | "read-aloud"
  | "keyboard-shortcuts"

function readBool(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true"
  } catch {
    return false
  }
}

function readNumber(key: string, fallback: number): number {
  try {
    const val = localStorage.getItem(key)
    return val !== null ? parseInt(val, 10) : fallback
  } catch {
    return fallback
  }
}

function readStringArray(key: string): string[] {
  try {
    const val = localStorage.getItem(key)
    return val ? (JSON.parse(val) as string[]) : []
  } catch {
    return []
  }
}

/** Returns per-user storage keys so onboarding state is user-scoped. */
function makeKeys(userId: string | undefined) {
  const prefix = userId ? `ditto-onboarding:${userId}` : "ditto-onboarding"
  return {
    dismissed: `${prefix}:dismissed`,
    step: `${prefix}:step`,
    tooltipsSeen: `${prefix}:tooltips-seen`,
    messageCount: `${prefix}:message-count`,
    lowCreditsSuggested: `${prefix}:low-credits-suggested`,
  }
}

/**
 * Hook to manage first-time user onboarding state.
 *
 * Pass an accessor for the authenticated user's uid so state is scoped
 * per-user and re-keyed reactively once auth resolves. This prevents the race
 * where HomeScreen mounts before Firebase auth completes, which would otherwise
 * cause localStorage reads to use unscoped keys (no uid yet).
 *
 * Pass serverDismissed to sync with the backend — when the server reports the
 * overlay was already dismissed (e.g. on a different device), the local signal
 * is updated immediately, making onboarding cross-device/cross-browser.
 *
 * Tracks:
 * - Whether the onboarding overlay has been dismissed
 * - Which step of onboarding the user is on (0-4)
 * - Which feature tooltips have been seen
 * - Message count for progressive feature disclosure (stops at 5 messages)
 * - Milestone toasts fired via Sonner (phases 2 and 4)
 */
export function useOnboarding(
  userId?: Accessor<string | undefined>,
  serverDismissed?: Accessor<boolean | undefined>
) {
  // Reactive keys: recomputed whenever the userId accessor resolves.
  // This ensures localStorage reads always use the correct per-user prefix even
  // if auth was still pending when HomeScreen first mounted.
  const keys = createMemo(() => makeKeys(userId?.()))

  const [isDismissed, setIsDismissed] = createSignal(readBool(keys().dismissed))
  const [step, setStep] = createSignal(readNumber(keys().step, 0))
  const [tooltipsSeen, setTooltipsSeen] = createSignal<string[]>(
    readStringArray(keys().tooltipsSeen)
  )
  const [messageCount, setMessageCount] = createSignal(
    readNumber(keys().messageCount, 0)
  )

  // Re-sync all signals from localStorage when keys change (auth resolves).
  // This handles the case where uid was undefined at mount and keys used the
  // unscoped prefix — once uid is available the signals are updated to reflect
  // per-user state.
  createEffect(() => {
    const k = keys()
    setIsDismissed(readBool(k.dismissed))
    setStep(readNumber(k.step, 0))
    setTooltipsSeen(readStringArray(k.tooltipsSeen))
    setMessageCount(readNumber(k.messageCount, 0))
  })

  // Sync with server state: if the backend reports dismissed (e.g. from another
  // device), mirror that locally so the overlay doesn't re-appear.
  createEffect(() => {
    if (serverDismissed?.() === true && !isDismissed()) {
      try {
        localStorage.setItem(keys().dismissed, "true")
      } catch {
        // ignore
      }
      setIsDismissed(true)
    }
  })

  const dismiss = (
    source: "x-button" | "get-started" | "backdrop" = "x-button"
  ) => {
    try {
      localStorage.setItem(keys().dismissed, "true")
    } catch {
      // localStorage may be unavailable in some contexts
    }
    track("onboarding_dismissed", { source, step: step() })
    setIsDismissed(true)
    // Persist to backend so dismissal survives across devices/browsers.
    // Fire-and-forget: localStorage is the local fallback if this fails.
    updateUserPreferences({ onboardingDismissed: true }).catch(() => {
      // Non-fatal — local state is already set above
    })
  }

  const advanceStep = (nextStep: number) => {
    try {
      localStorage.setItem(keys().step, String(nextStep))
    } catch {
      // ignore
    }
    setStep(nextStep)
  }

  const markTooltipSeen = (id: OnboardingTooltipId) => {
    const current = tooltipsSeen()
    if (current.includes(id)) return
    const updated = [...current, id]
    try {
      localStorage.setItem(keys().tooltipsSeen, JSON.stringify(updated))
    } catch {
      // ignore
    }
    setTooltipsSeen(updated)
  }

  const hasSeenTooltip = (id: OnboardingTooltipId) =>
    tooltipsSeen().includes(id)

  const incrementMessageCount = () => {
    const next = messageCount() + 1
    try {
      localStorage.setItem(keys().messageCount, String(next))
    } catch {
      // ignore
    }
    setMessageCount(next)

    // Phase 2: celebrate first message — Ditto is forming memories
    if (next === 1) {
      advanceStep(2)
      toast("Ditto is forming memories 🧠", {
        description:
          "As you chat, Ditto builds a personal memory of you — no more repeating yourself.",
        duration: 6000,
      })
    }
    // Phase 4: power user keyboard shortcut tip after 5 messages
    if (next === 5 && step() < 4) {
      advanceStep(4)
      toast("You're a power user now ⌨️", {
        description:
          "Press ⌘+/ (or Ctrl+/) anytime to see all keyboard shortcuts.",
        duration: 6000,
      })
    }
  }

  /**
   * Shows a one-time toast suggesting the right subscription plan when the
   * user's credit balance drops below the low-credits threshold.
   *
   * Only fires for free-tier users (planTier === 0) who haven't seen it yet.
   * Call this whenever fresh balance data is available (e.g. after each message).
   */
  const suggestPlanIfLowCredits = (balance: number, planTier: number) => {
    if (planTier > 0) return
    if (balance > LOW_CREDITS_THRESHOLD) return
    if (readBool(keys().lowCreditsSuggested)) return
    try {
      localStorage.setItem(keys().lowCreditsSuggested, "true")
    } catch {
      // ignore
    }
    track("onboarding_low_credits_suggestion_shown", { balance, planTier })
    toast("You're running low on credits 💳", {
      description:
        "Based on your usage, a subscription is a great fit. Open Settings → Subscription to choose: Flex ($5/mo), Plus ($10/mo), or Pro ($20/mo).",
      duration: 10000,
    })
  }

  return {
    isDismissed,
    step,
    tooltipsSeen,
    messageCount,
    dismiss,
    advanceStep,
    markTooltipSeen,
    hasSeenTooltip,
    incrementMessageCount,
    suggestPlanIfLowCredits,
  }
}
