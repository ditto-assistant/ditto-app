import { Component } from "solid-js"
import { Badge } from "@/components/ui/badge"

/** fmtCost renders millicents as dollars (100_000 millicents = $1). */
export const fmtCost = (mc: number) =>
  `$${(mc / 100_000).toFixed(mc > 0 && mc < 100_000 ? 4 : 2)}`

export const fmtDateTime = (s?: string | null) =>
  s ? new Date(s).toLocaleString() : "—"

type BadgeVariant =
  | "default"
  | "success"
  | "secondary"
  | "destructive"
  | "outline"

function variantForStatus(status: string): BadgeVariant {
  switch (status) {
    case "completed":
      return "success"
    case "failed":
    case "cancelled":
      return "destructive"
    case "awaiting_approval":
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

/** StatusBadge renders a run/action/automation status as a colored pill. */
export const StatusBadge: Component<{ status: string }> = (props) => (
  <Badge variant={variantForStatus(props.status)}>
    {props.status.replace(/_/g, " ")}
  </Badge>
)
