import { msg } from "@/i18n"

/** The GitHub actions a PR chat runs, or holds on a card, for the person. */
const PERSONAL_PR_ACTION_LABELS: Record<string, string> = {
  personal_github_submit_review: msg("GitHub review"),
  personal_github_merge_pull_request: msg("Merge pull request"),
}

export const personalPRActionLabel = (toolName?: string) =>
  toolName ? PERSONAL_PR_ACTION_LABELS[toolName] : undefined

/**
 * True when the action already happened because the person asked for it. Every
 * other result is a card that waits for them, so it must not read as done.
 */
export const personalPRActionDone = (result: unknown) =>
  typeof result === "object" &&
  result !== null &&
  (result as { done?: unknown }).done === true
