import { msg } from "solid-translate"
import type { TranslateFn } from "@/i18n"

const INFERENCE_TOKENS_PER_DOLLAR = 1_000_000_000
const TOKEN_SUFFIXES = [
  { threshold: 1_000_000_000_000_000, suffix: "Q" },
  { threshold: 1_000_000_000_000, suffix: "T" },
  { threshold: 1_000_000_000, suffix: "B" },
  { threshold: 1_000_000, suffix: "M" },
  { threshold: 1_000, suffix: "K" },
] as const

export function formatDollarBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format((balance ?? 0) / INFERENCE_TOKENS_PER_DOLLAR)
}

export function formatTokenBalance(balance?: number, t?: TranslateFn) {
  const tokens = balance ?? 0
  const absoluteTokens = Math.abs(tokens)
  const suffix =
    TOKEN_SUFFIXES.find((candidate) => absoluteTokens >= candidate.threshold) ??
    null
  const displayValue = suffix ? tokens / suffix.threshold : tokens
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(displayValue)

  const amount = `${formatted}${suffix?.suffix ?? ""}`
  return t ? t(msg("{{amount}} credits"), { amount }) : `${amount} credits`
}

/**
 * Compact credit count for plans, balances, and top-up packs without converting
 * credits into dollars (e.g. 60_000_000_000 -> "60B", 2_500_000_000 -> "2.5B").
 */
export function formatCreditAmount(creditUnits?: number): string {
  const units = creditUnits ?? 0
  if (!Number.isFinite(units) || units === 0) return "0"
  const abs = Math.abs(units)
  let suffixIndex = TOKEN_SUFFIXES.findIndex(
    (candidate) => abs >= candidate.threshold
  )
  let digits = abs >= 1_000_000_000 ? 2 : 1
  // Promote values whose rounded display would reach 1,000 of the current unit
  // (e.g. 999_999_999 -> "1B" rather than "1,000M").
  while (suffixIndex > 0) {
    const threshold = TOKEN_SUFFIXES[suffixIndex]!.threshold
    const scale = 10 ** digits
    if (Math.round((abs / threshold) * scale) / scale < 1000) break
    suffixIndex -= 1
    digits = TOKEN_SUFFIXES[suffixIndex]!.threshold >= 1_000_000_000 ? 2 : 1
  }
  const suffix = suffixIndex >= 0 ? TOKEN_SUFFIXES[suffixIndex]! : null
  const value = suffix ? units / suffix.threshold : units
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: suffix ? digits : 0,
  }).format(value)
  return `${formatted}${suffix?.suffix ?? ""}`
}

export function formatCredits(creditUnits?: number, t?: TranslateFn): string {
  const amount = formatCreditAmount(creditUnits)
  return t ? t(msg("{{amount}} credits"), { amount }) : `${amount} credits`
}

/** Share of this week's plan usage that is left, e.g. "99%". */
export function formatWeeklyRemaining(limit: {
  remaining: number
  totalLimit: number
}): string {
  const share = (100 * limit.remaining) / Math.max(limit.totalLimit, 1)
  return `${Math.max(0, Math.min(100, Math.round(share)))}%`
}

/**
 * A share of plan usage as a percentage, e.g. 0.123 -> "12.3%". Small shares
 * keep two significant digits ("0.0036%") so a tiny charge never reads as 0%.
 */
export function formatUsageShare(share: number): string {
  const percent = 100 * Math.max(0, share)
  if (percent < 0.0001) return "<0.0001%"
  const formatted = new Intl.NumberFormat("en-US", {
    ...(percent < 1
      ? { maximumSignificantDigits: 2 }
      : { maximumFractionDigits: 1 }),
  }).format(percent)
  return `${formatted}%`
}

/**
 * What a charge on a weekly plan took: a share of the week's usage, Ditto usage
 * credits from the balance, or both. Empty when it says neither.
 */
export function weeklyChargeParts(
  charge: { planShare?: number; walletCredits?: number },
  t: TranslateFn
): string[] {
  const credits = charge.walletCredits ?? 0
  const parts: string[] = []
  // A week that was already used up pays nothing, so only the credits show.
  if (charge.planShare !== undefined && (charge.planShare > 0 || !credits)) {
    parts.push(
      t(msg("{{percent}} of weekly usage"), {
        percent: formatUsageShare(charge.planShare),
      })
    )
  }
  if (credits > 0) {
    parts.push(
      t(msg("{{amount}} Ditto usage credits"), {
        amount: formatCreditAmount(credits),
      })
    )
  }
  return parts
}

/**
 * Formats remaining duration until the next weekly reset (Monday 00:00 UTC),
 * e.g. "3d 4h", "5h 20m", "18m", or "<1m".
 */
export function formatTimeUntilReset(
  resetAtIso: string,
  now: Date = new Date()
): string {
  const targetMs = Date.parse(resetAtIso)
  if (Number.isNaN(targetMs)) return ""
  const diffMs = targetMs - now.getTime()
  if (diffMs <= 0) return ""
  const totalMinutes = Math.floor(diffMs / 60_000)
  if (totalMinutes < 1) return "<1m"
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${minutes}m`
}

/**
 * Format a single message's cost (same unit as user.balance: 1e9 credits =
 * $1). Per-message costs are usually sub-cent, so unlike formatDollarBalance
 * this keeps enough precision to be meaningful: >= $0.01 uses 2 decimals,
 * smaller amounts show 4, and dust rounds to "<$0.0001".
 */
export function formatMessageCost(costCredits?: number) {
  const usd = (costCredits ?? 0) / INFERENCE_TOKENS_PER_DOLLAR
  if (usd === 0) return "$0.00"
  if (usd < 0.0001) return "<$0.0001"
  const digits = usd >= 0.01 ? 2 : 4
  return `$${usd.toFixed(digits)}`
}

/** Compact token count for inline badges: 950, 12.4K, 1.2M. */
export function formatCompactTokens(count?: number) {
  const n = count ?? 0
  const abs = Math.abs(n)
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return `${n}`
}

export function formatSubscriptionStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}
