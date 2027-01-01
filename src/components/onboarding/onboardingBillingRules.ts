import {
  type AutoTopUp,
  autoTopUpSupportsFee,
  autoTopUpTerms,
  validAutoTopUpLimits,
} from "@/api/autoTopUp"
import type { User } from "@/api/getUser"
import type { OnboardingProfile } from "@/api/onboardingProfile"
import type { ResourceSubscription } from "@/api/resourceSubscriptions"
import {
  CONVERSATIONAL_ONBOARDING_MARKER,
  SETUP_BILLING_STEP,
} from "@/lib/conversationalOnboarding"
import { getMemoryText } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"

/**
 * What the auto top-up offer turns on: $5 of credits whenever the balance is
 * below $5, at most $20 charged in a calendar month. The processing fee comes
 * on top (cardAskFeeCents). Settings › Usage changes them. The card prints
 * these numbers, so the offer and the request cannot drift apart.
 */
export const CARD_ASK_AUTO_TOP_UP = {
  amountCents: 500,
  thresholdCents: 500,
  monthlyBudgetCents: 2000,
} as const

/** The processing fee charged on top of each offered refill. */
export const cardAskFeeCents = (config: AutoTopUp): number =>
  autoTopUpTerms(config, CARD_ASK_AUTO_TOP_UP.amountCents).feeCents

/** Whether this server can turn on exactly what the card offers. */
function offerAccepted(config: AutoTopUp): boolean {
  const { amountCents, thresholdCents, monthlyBudgetCents } =
    CARD_ASK_AUTO_TOP_UP
  return (
    autoTopUpSupportsFee(config) &&
    validAutoTopUpLimits(
      amountCents,
      thresholdCents,
      monthlyBudgetCents,
      autoTopUpTerms(config, amountCents)
    )
  )
}

/** Wallet credit units in one cent (backend: 1B units to the dollar). */
const CREDIT_UNITS_PER_CENT = 10_000_000

/** "New user": how long after finishing setup the ask may still appear. */
export const CARD_ASK_WINDOW_MS = 14 * 24 * 60 * 60 * 1000

/**
 * Whether this account's setup record allows the ask: it went through chat
 * setup, finished it (not Skip setup), did so recently, and has not answered
 * the ask before.
 */
export function cardAskAllowed(
  profile: Pick<OnboardingProfile, "steps" | "completedAt" | "dismissedAt">,
  now: number
): boolean {
  if (profile.steps[CONVERSATIONAL_ONBOARDING_MARKER] !== "completed")
    return false
  if (profile.steps[SETUP_BILLING_STEP]) return false
  if (!profile.completedAt || profile.dismissedAt) return false
  // This browser finished setup and the server has not said when.
  if (profile.completedAt === "local") return true
  // Any other value that is not a date compares false.
  return now - Date.parse(profile.completedAt) < CARD_ASK_WINDOW_MS
}

/**
 * Whether Ditto has answered usefully: a settled reply with words in it, to a
 * message the person sent or to an app they connected. Setup's own scripted
 * cards, saved memories and interrupted replies do not count.
 */
export function hasUsefulReply(messages: readonly Memory[]): boolean {
  return messages.some(
    (message) =>
      (!message.messageOrigin || message.messageOrigin === "app_connected") &&
      !message.agentSaved &&
      !message.interrupted &&
      getMemoryText(message).response.trim() !== ""
  )
}

/** Whether the account pays already, on a plan of either billing generation. */
export function alreadyPays(
  user: Pick<User, "planTier" | "subscriptionStatus" | "stripeCustomerID">,
  subscription: Pick<ResourceSubscription, "planKey">
): boolean {
  return (
    user.planTier > 0 ||
    user.subscriptionStatus !== "free" ||
    !!user.stripeCustomerID ||
    !["", "free"].includes(subscription.planKey)
  )
}

/**
 * Which ask to make. `card` only while no card is saved; `auto` only right
 * after this ask itself saved one. Anything but a plain "off" (paused
 * purchases, a pending charge, a failure, a hold) asks nothing, and neither
 * does a server that cannot make the $5 offer.
 */
export function cardAskStage(
  config: AutoTopUp,
  cameFromAsk: boolean
): "card" | "auto" | null {
  if (config.enabled || config.pending) return null
  if (config.status !== "disabled" && config.status !== "ready") return null
  if (!offerAccepted(config)) return null
  if (!config.paymentMethodReady) return "card"
  return cameFromAsk ? "auto" : null
}

/**
 * Whether turning auto top-up on charges at once: the backend refills as soon
 * as the setting is saved when the balance is already under the threshold,
 * which a new account's free credits usually are.
 */
export function chargesNow(balance: number): boolean {
  return balance < CARD_ASK_AUTO_TOP_UP.thresholdCents * CREDIT_UNITS_PER_CENT
}

/**
 * The free credits left as a whole percentage, never 0 while some remain. Null
 * when there is nothing to show: none left, or none were granted. Credits from
 * elsewhere, such as a referral, can lift the balance past the grant.
 */
export function freeCreditsLeft(
  balance: number,
  granted: number
): number | null {
  if (balance <= 0 || granted <= 0) return null
  return Math.min(100, Math.max(1, Math.floor((100 * balance) / granted)))
}

const usd = (cents: number, digits: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100)

/** "$25", or "$25.50" when there are cents. */
export const centsAsDollars = (cents: number): string =>
  usd(cents, cents % 100 === 0 ? 0 : 2)

/** A wallet balance as dollars, rounded down to the cent. */
export const balanceAsDollars = (balance: number): string =>
  usd(Math.max(0, Math.floor(balance / CREDIT_UNITS_PER_CENT)), 2)
