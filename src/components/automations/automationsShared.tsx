import { Component } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { msg, type TranslateFn, useT } from "@/i18n"
import { formatCredits } from "@/lib/billingFormat"

/** 100_000 millicents and 1_000_000_000 credits are both one dollar. */
const CREDITS_PER_MILLICENT = 10_000

/**
 * fmtCost renders millicents as credits, the unit of the balance they are
 * spent from. Dollars belong on Receipts, the accounting view.
 */
export const fmtCost = (mc: number, t: TranslateFn) =>
  formatCredits(mc * CREDITS_PER_MILLICENT, t)

export const fmtDateTime = (s?: string | null) =>
  s ? new Date(s).toLocaleString() : "—"

/**
 * "Oct 5, 7:34 PM": a time a person reads at a glance. The year is added only
 * when it is not this one. The full timestamp belongs on the element's title.
 */
export const fmtShortDateTime = (s?: string | null) => {
  if (!s) return "—"
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

type BadgeVariant =
  | "default"
  | "success"
  | "secondary"
  | "destructive"
  | "warning"
  | "outline"

function variantForStatus(status: string): BadgeVariant {
  switch (status) {
    case "completed":
      return "success"
    case "failed":
    case "cancelled":
      return "destructive"
    // awaiting_approval is the one status that requires the USER to act, so it
    // must read as louder than a finished run — not quieter. It was rendered as
    // the faintest variant while hundreds of runs sat parked unnoticed.
    case "awaiting_approval":
      return "warning"
    case "applied":
      return "outline"
    case "rejected":
    case "expired":
    // A step gated off by its run-only-if condition — informational, not bad.
    case "skipped":
      return "secondary"
    case "running":
    case "pending":
      return "secondary"
    default:
      return "secondary"
  }
}

// Human-readable (translatable) labels for the known statuses; unknown statuses
// fall back to the underscores-to-spaces form untranslated.
const STATUS_LABELS: Record<string, string> = {
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  awaiting_approval: msg("Awaiting approval"),
  applied: msg("Applied"),
  rejected: msg("Rejected"),
  expired: msg("Expired"),
  skipped: msg("Skipped"),
  running: msg("Running"),
  pending: msg("Pending"),
}

/** StatusBadge renders a run/action/automation status as a colored pill. */
export const StatusBadge: Component<{ status: string }> = (props) => {
  const t = useT()
  return (
    <Badge variant={variantForStatus(props.status)}>
      {t(STATUS_LABELS[props.status] ?? props.status.replace(/_/g, " "))}
    </Badge>
  )
}
