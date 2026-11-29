import type { InstructionLearning } from "@/api/instructionExtensions"

// Copy for the scheduled preference-learning workflow (DITTO-3245). The
// backend sends fixed codes only; every sentence a person reads is here.

const ABSTENTION_REASONS: Record<string, string> = {
  no_evidence: "Ditto found no direct preference in your recent memories.",
  conflicting:
    "Your memories disagreed, so Main Ditto left this preference blank.",
  personal_data_unavailable:
    "Your memories use encryption that background learning can't open.",
  shared_scope:
    "Learning uses your personal memories only, never a shared space.",
  user_override: "Your own instructions replace learned preferences here.",
  instruction_limit:
    "Ditto found a preference, but your instruction list is full. Remove an instruction to make room.",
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
    // `sources` is what is in use now, not a tally of that run: an opt-out
    // or an excerpt that no longer opens lowers it.
    // A payload without a count says nothing about what is in use.
    const sources = learning.sources
    if (sources === undefined) return `${prefix}: finished.`
    return sources > 0
      ? `${prefix}: finished. Learned preferences in use come from ${sources} ${sources === 1 ? "memory" : "memories"}.`
      : `${prefix}: finished. No learned preferences are in use right now.`
  }
  if (run.outcome === "error")
    return `${prefix} didn't finish. Ditto will try again soon and kept what it had already learned.`
  // Only an abstention saved nothing; an outcome this client does not know
  // gets neutral copy rather than a guess.
  if (run.outcome !== "abstained") return `${prefix}: finished.`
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
      return pausedText(learning.pausedBy)
    case "running":
      return "Checking your memories now."
    // The worker only checks active agents; not a plan or switch issue.
    case "inactive":
      return "This agent is inactive. Checks only run for active agents."
  }
  const at = when(learning.nextCheckAt)
  return at ? `Next check: ${at}.` : "Not scheduled."
}

// Each names the switch that is actually off, so the copy never asks for a
// switch that is already on.
const PAUSE_REASONS: Record<string, string> = {
  instructions_off:
    "Paused because Use custom instructions is off here. Turn it on and save to resume.",
  learning_off:
    "Paused. Turn on Learn preferences from memories and save to resume.",
  account_instructions_off:
    "Paused by Your account: custom instructions are off there. Turn them on in Your account to resume.",
  account_learning_off:
    "Paused by Your account: learning is off there. Turn it on in Your account to resume.",
}

function pausedText(pausedBy: string | undefined): string {
  return PAUSE_REASONS[pausedBy ?? ""] ?? "Paused."
}

/** A topic's maintenance status in words; unknown codes read as pending. */
export function topicStatusText(status: string | undefined): string {
  return TOPIC_STATUSES[status ?? ""] ?? "Awaiting next check"
}
