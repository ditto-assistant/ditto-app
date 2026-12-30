import type { Automation } from "@/api/automations"
import { readableRunError } from "@/components/recipes/runPresentation"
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
  /** Where the money is restored, when that is what it waits for. */
  restore?: "credits" | "spend_limit"
}

const CREATOR_INACTIVE = "paused_creator_inactive"

/**
 * A colleague's workflow that runs in the name of somebody who isn't active.
 * Nobody else can start or resume it, so nothing may offer to.
 */
export function waitsForCreator(a: Pick<Automation, "attention">): boolean {
  return a.attention === CREATOR_INACTIVE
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
        detail: readableRunError(a.attentionDetail),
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
    case "paused_funds":
      return {
        tone: "critical",
        chip: msg("paused · out of credits"),
        summary: msg(
          "Paused because the credits that pay for it ran out. It turns back on by itself, usually within a couple of minutes of credits being added."
        ),
        detail: "",
        resumable: false,
        restore: "credits",
      }
    case "paused_spend_limit":
      return {
        tone: "critical",
        chip: msg("paused · spending limit"),
        summary: msg(
          "Paused because an organization spending limit was reached. It turns back on by itself when the owner raises the limit or the limit resets."
        ),
        detail: "",
        resumable: false,
        restore: "spend_limit",
      }
    case CREATOR_INACTIVE:
      return {
        tone: "warning",
        chip: msg("paused"),
        summary: msg(
          "Paused, because it runs in the name of the person who created it, and that person isn't active right now. To keep it going, create it again under your own name."
        ),
        detail: "",
        resumable: false,
      }
    case "insufficient_balance":
      return {
        tone: "warning",
        chip: msg("can't run · low credits"),
        summary: msg(
          "Runs are being skipped because your credits don't cover this workflow. It stays on schedule and runs again by itself once you add credits."
        ),
        detail: "",
        resumable: false,
        restore: "credits",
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
      detail: readableRunError(a.attentionDetail),
      resumable: false,
    }
  }
  return null
}
