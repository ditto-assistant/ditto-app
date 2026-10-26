import { formatTokens } from "@/components/onboarding/onboardingModel"
import { msg, type TranslateFn } from "@/i18n"
import { toast } from "@/lib/toast"

/**
 * Tells the user a chat app connection earned the chat app bonus. The backend
 * grants it at most once per app and account (never on a reconnect), so a zero
 * amount is the normal case for a returning user and says nothing.
 */
export function announceConnectionBonus(
  amount: number,
  name: string,
  t: TranslateFn
): void {
  if (!(amount > 0)) return
  toast.success(
    t(msg("You earned {{amount}} free credits for connecting {{name}}."), {
      amount: formatTokens(amount),
      name,
    })
  )
}
