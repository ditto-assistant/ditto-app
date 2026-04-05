import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { track } from "@/lib/analytics"

const STORAGE_KEYS = {
  dismissed: "ditto-onboarding-dismissed",
  step: "ditto-onboarding-step",
  tooltipsSeen: "ditto-onboarding-tooltips-seen",
  messageCount: "ditto-onboarding-message-count",
  lowCreditsSuggested: "ditto-low-credits-suggested",
} as const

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

/**
 * Hook to manage first-time user onboarding state.
 *
 * Tracks:
 * - Whether the onboarding overlay has been dismissed
 * - Which step of onboarding the user is on (0-4)
 * - Which feature tooltips have been seen
 * - Message count for progressive feature disclosure (stops at 5 messages)
 * - Milestone toasts fired via Sonner (phases 2 and 4)
 */
export function useOnboarding() {
  const [isDismissed, setIsDismissed] = createSignal(
    readBool(STORAGE_KEYS.dismissed)
  )
  const [step, setStep] = createSignal(readNumber(STORAGE_KEYS.step, 0))
  const [tooltipsSeen, setTooltipsSeen] = createSignal<string[]>(
    readStringArray(STORAGE_KEYS.tooltipsSeen)
  )
  const [messageCount, setMessageCount] = createSignal(
    readNumber(STORAGE_KEYS.messageCount, 0)
  )

  const dismiss = (
    source: "x-button" | "get-started" | "backdrop" = "x-button"
  ) => {
    try {
      localStorage.setItem(STORAGE_KEYS.dismissed, "true")
    } catch {
      // localStorage may be unavailable in some contexts
    }
    track("onboarding_dismissed", { source, step: step() })
    setIsDismissed(true)
  }

  const advanceStep = (nextStep: number) => {
    try {
      localStorage.setItem(STORAGE_KEYS.step, String(nextStep))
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
      localStorage.setItem(STORAGE_KEYS.tooltipsSeen, JSON.stringify(updated))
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
      localStorage.setItem(STORAGE_KEYS.messageCount, String(next))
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
    if (readBool(STORAGE_KEYS.lowCreditsSuggested)) return
    try {
      localStorage.setItem(STORAGE_KEYS.lowCreditsSuggested, "true")
    } catch {
      // ignore
    }
    track("onboarding_low_credits_suggestion_shown", { balance, planTier })
    toast("You're running low on credits 💳", {
      description:
        "Based on your usage, a subscription might be a great fit. Open Settings → Subscription to see plans starting at $5/mo.",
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
