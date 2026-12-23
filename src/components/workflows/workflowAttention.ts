import type { Automation } from "@/api/automations"
import { msg } from "@/i18n"

/**
 * Why a scheduled workflow needs its owner, in words they can act on.
 *
 * "paused" alone was the whole story the list ever told, and a workflow the
 * SYSTEM paused for failing looked identical to one the owner paused on
 * purpose — so nobody knew to go and fix it. Worse, a workflow whose every run
 * was failing or being refused showed nothing at all.
 */
export interface WorkflowAttention {
  /** "critical" stopped the workflow; "warning" means it is degraded. */
  tone: "critical" | "warning"
  /** Short chip text for a list row. */
  chip: string
  /** One sentence: what happened and what to do. */
  summary: string
  /** The recorded error, when there is one worth showing verbatim. */
  detail: string
  /** True when turning the workflow back on is the way forward. */
  resumable: boolean
}

export function attentionFor(a: Automation): WorkflowAttention | null {
  switch (a.attention) {
    case "paused_failures":
      return {
        tone: "critical",
        chip: msg("paused · failing"),
        summary: msg(
          "Paused automatically after failing {{count}} runs in a row. Fix the problem below, then resume it."
        ),
        detail: a.attentionDetail,
        resumable: true,
      }
    case "paused_budget":
      return {
        tone: "warning",
        chip: msg("paused · budget reached"),
        summary: msg(
          "Paused automatically because it reached its spending budget. Raise the budget, then resume it."
        ),
        detail: "",
        resumable: true,
      }
    case "insufficient_balance":
      return {
        tone: "warning",
        chip: msg("can't run · balance empty"),
        summary: msg(
          "Runs are being skipped because your balance is empty. It stays on schedule and runs again by itself once you top up."
        ),
        detail: "",
        resumable: false,
      }
  }
  // Still on schedule, but the last runs failed: say so before it pauses.
  if (a.enabled && a.consecutiveFailures > 0) {
    return {
      tone: "warning",
      chip: msg("failing"),
      summary:
        a.consecutiveFailures === 1
          ? msg(
              "The last run failed. It stays on schedule; if it keeps failing it pauses itself."
            )
          : msg(
              "The last {{count}} runs failed. It stays on schedule; if it keeps failing it pauses itself."
            ),
      detail: a.attentionDetail,
      resumable: false,
    }
  }
  return null
}
