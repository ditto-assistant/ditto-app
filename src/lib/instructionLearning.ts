import type { InstructionLearning } from "@/api/instructionExtensions"

// Copy for the scheduled preference-learning workflow (DITTO-3245). The
// backend sends fixed codes only; every sentence a person reads is here.

const ABSTENTION_REASONS: Record<string, string> = {
  no_evidence: "Ditto found no direct preference in your recent memories.",
  conflicting: "Your memories disagreed, so Ditto left this unchanged.",
  personal_data_unavailable:
    "Your memories use encryption that background learning can't open.",
  shared_scope:
    "Learning uses your personal memories only, never a shared space.",
  user_override: "Your own instructions replace learned preferences here.",
}

const TOPIC_STATUSES: Record<string, string> = {
  completed: "Up to date",
  abstained: "No clear statements found",
  conflicting: "Statements conflict, so this was left blank",
  unavailable: "Background learning can't open these memories",
  shared: "Not maintained in shared spaces",
}

function when(iso: string | null | undefined): string {
  if (!iso) return ""
  const time = Date.parse(iso)
  return Number.isNaN(time) ? "" : new Date(time).toLocaleString()
}

/** One sentence about the most recent scheduled check. */
export function lastRunText(learning: InstructionLearning): string {
  const run = learning.lastRun
  if (!run) return "No check has run yet."
  const at = when(run.at)
  const prefix = at ? `Last check (${at})` : "Last check"
  if (run.outcome === "completed") {
    const sources = learning.sources ?? 0
    return sources > 0
      ? `${prefix}: learned from ${sources} ${sources === 1 ? "memory" : "memories"}.`
      : `${prefix}: up to date.`
  }
  if (run.outcome === "error")
    return `${prefix} didn't finish. Ditto will try again soon and kept what it had already learned.`
  const reason = ABSTENTION_REASONS[run.reason ?? ""]
  return reason
    ? `${prefix}: nothing saved. ${reason}`
    : `${prefix}: nothing saved.`
}

/** When the next check happens, or why there is none. */
export function nextCheckText(learning: InstructionLearning): string {
  switch (learning.state) {
    case "ineligible":
      return "Not scheduled: learning is available on Hero and Legend."
    case "paused":
      return "Paused. Turn on Learn preferences from memories and save to resume."
    case "running":
      return "Checking your memories now."
  }
  const at = when(learning.nextCheckAt)
  return at ? `Next check: ${at}.` : "Not scheduled."
}

/** A topic's maintenance status in words; unknown codes read as pending. */
export function topicStatusText(status: string | undefined): string {
  return TOPIC_STATUSES[status ?? ""] ?? "Awaiting next check"
}
