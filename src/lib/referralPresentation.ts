import {
  isReferralStatus,
  type Referral,
  type ReferralOffer,
  type ReferralStatus,
} from "@/api/referrals"
import { msg } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"

const DAY_MS = 24 * 60 * 60 * 1000
// Backend lifecycle windows (docs/referrals.md): 90 days from attribution to
// subscribe, Stayed Bonus 90 days after the first payment.
const ATTRIBUTION_WINDOW_DAYS = 90
const STAYED_AFTER_DAYS = 90

export type ReferralBadgeVariant =
  | "outline"
  | "secondary"
  | "success"
  | "warning"

type StatusCopy = {
  label: string
  description: string
  variant: ReferralBadgeVariant
}

const STATUS_COPY: Record<ReferralStatus, StatusCopy> = {
  attributed: {
    label: msg("Signed up"),
    description: msg("Signed up, not subscribed yet"),
    variant: "outline",
  },
  converted: {
    label: msg("Subscribed"),
    description: msg("Subscribed, waiting for day 30"),
    variant: "secondary",
  },
  qualified: {
    label: msg("Counted"),
    description: msg("Your invite counted"),
    variant: "success",
  },
  stayed: {
    label: msg("Stayed"),
    description: msg("Stayed 90 days, Stayed Bonus paid"),
    variant: "success",
  },
  expired: {
    label: msg("Expired"),
    description: msg("Didn't subscribe within 90 days"),
    variant: "outline",
  },
  disqualified: {
    label: msg("Didn't count"),
    description: msg("Refund, chargeback, or a program rule"),
    variant: "warning",
  },
}

const UNKNOWN_STATUS: StatusCopy = {
  label: msg("Unknown"),
  description: msg("Status unavailable"),
  variant: "outline",
}

/** Chip label, one-line meaning and chip variant for a referral status. */
export function referralStatusCopy(status: string): StatusCopy {
  return isReferralStatus(status) ? STATUS_COPY[status] : UNKNOWN_STATUS
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

export type ReferralMilestone = {
  /** A msg() template with a {{date}} placeholder. */
  label: string
  at: Date
}

/**
 * The next thing that happens to a referral, or null once it is settled.
 * `converted` uses the backend's `qualifiesAt`; the other dates are derived
 * from the lifecycle windows because the API does not send them.
 */
export function nextReferralMilestone(
  referral: Referral
): ReferralMilestone | null {
  switch (referral.status) {
    case "attributed": {
      const attributed = parseTime(referral.attributedAt)
      if (attributed === null) return null
      return {
        label: msg("Has until {{date}} to subscribe"),
        at: new Date(attributed + ATTRIBUTION_WINDOW_DAYS * DAY_MS),
      }
    }
    case "converted": {
      const qualifies = parseTime(referral.qualifiesAt)
      if (qualifies === null) return null
      return { label: msg("Day 30 check on {{date}}"), at: new Date(qualifies) }
    }
    case "qualified": {
      const converted = parseTime(referral.convertedAt)
      if (converted === null) return null
      return {
        label: msg("Stayed Bonus on {{date}} if still subscribed"),
        at: new Date(converted + STAYED_AFTER_DAYS * DAY_MS),
      }
    }
    default:
      return null
  }
}

export function formatReferralDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

/**
 * "$2.50" for one plan, "$2.50 to $50.00" across several; "" for no offer.
 * Amounts are tokens (1B tokens = $1).
 */
export function formatOfferRange(offer: readonly ReferralOffer[]): string {
  const amounts = offer
    .map((item) => item.refereeTokens)
    .filter((tokens) => tokens > 0)
  if (amounts.length === 0) return ""
  const low = Math.min(...amounts)
  const high = Math.max(...amounts)
  return low === high
    ? formatDollarBalance(low)
    : `${formatDollarBalance(low)} to ${formatDollarBalance(high)}`
}

/** "$5/mo" from integer cents; "" when unknown. */
export function formatMonthlyPriceCents(cents: number): string {
  if (!cents || cents <= 0) return ""
  const dollars = cents / 100
  return `${new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: dollars % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(dollars)}/mo`
}
