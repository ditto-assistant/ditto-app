import { createSignal } from "solid-js"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

/**
 * Tool-result kinds the chat renders as an interactive card (an approval, a
 * proposal, a workflow control). Shared by MessagePartsRenderer, which draws
 * them, and the agent activity note, which must not fold one away while it
 * still waits on the person.
 */
export const INTERACTIVE_TOOL_RESULT_KINDS: ReadonlySet<string> = new Set([
  "artifact_delete_proposal",
  "automation_proposal",
  "browser_action_proposal",
  "browser_login_unlock",
  "composio_action_proposal",
  "feedback_followup_proposal",
  "feedback_proposal",
  "github_access_prompt",
  "job_approval_proposal",
  "recipe_proposal",
  "recipe_run_proposal",
  "recipe_update_proposal",
  "settings_proposal",
  "skill_imported",
  "ui_action",
  "tool_approval_proposal",
  "workflow_action_proposal",
  "workflow_approval_proposal",
  "workflow_authoring_started",
  "workflow_authoring_proposal",
  "workflow_card",
  "workflow_guide",
  "workflow_template_list",
  "x_write_proposal",
  "instagram_write_proposal",
])

export const getInteractiveToolResultRecord = (
  value: unknown
): Record<string, unknown> | null =>
  findStructuredOutputRecord(value, (record) => {
    const kind = record.kind
    return typeof kind === "string" && INTERACTIVE_TOOL_RESULT_KINDS.has(kind)
  })

/**
 * Statuses after which a card no longer asks the person for anything: decided,
 * launched (the person already confirmed and the work is under way), or
 * finished. Vocabulary from the approval/proposal cards in chat-message.
 * Waiting statuses (`pending`, `awaiting_approval`, `awaiting_confirmation`,
 * `draft`) and any status not listed here stay unresolved.
 */
const SETTLED_STATUSES: ReadonlySet<string> = new Set([
  "applied",
  "approved",
  "cancelled",
  "canceled",
  "committed",
  "completed",
  "confirmed",
  "created",
  "declined",
  "delivered",
  "denied",
  "dismissed",
  "done",
  "executed",
  "executing",
  "expired",
  "failed",
  "fanning_out",
  "queued",
  "ran",
  "rejected",
  "resolved",
  "running",
  "started",
  "succeeded",
  "superseded",
  "synthesizing",
])

/**
 * Job and workflow approvals carry the durable job/workflow status, where
 * `pending` means already approved and dispatched. Their cards
 * (JobApprovalCard, WorkflowApprovalCard `statusToCardState`) ask the person
 * only while the status is absent or `awaiting_approval`.
 */
const LIFECYCLE_APPROVAL_KINDS: ReadonlySet<string> = new Set([
  "job_approval_proposal",
  "workflow_approval_proposal",
])

const GITHUB_OAUTH_PROMPT_STATES: ReadonlySet<string> = new Set([
  "not_connected",
  "reconnect_required",
])

const GITHUB_PROMPT_SETTLED_STATUSES: ReadonlySet<string> = new Set([
  "cancelled",
  "canceled",
  "completed",
  "dismissed",
  "done",
  "expired",
  "resolved",
  "superseded",
])

const [githubOAuthConnected, setGitHubOAuthConnected] = createSignal(false)
const [resolvedGitHubPromptKeys, setResolvedGitHubPromptKeys] = createSignal<
  ReadonlySet<string>
>(new Set())

/**
 * Deterministic per-prompt key so acting on one repo prompt never resolves
 * another. Prefers the tool call id when available so even two identical
 * prompts stay independent; returns null for degenerate empty prompts.
 */
export const githubAccessPromptKey = (
  record: Record<string, unknown>,
  toolCallId?: string
): string | null => {
  const id = typeof toolCallId === "string" ? toolCallId.trim() : ""
  if (id) return `id:${id}`
  const state = typeof record.state === "string" ? record.state.trim() : ""
  const repos = Array.isArray(record.repositories)
    ? record.repositories
        .map((entry) =>
          entry && typeof entry === "object" && "repository" in entry
            ? String((entry as { repository?: unknown }).repository ?? "")
                .trim()
                .toLowerCase()
            : ""
        )
        .filter(Boolean)
        .sort()
    : []
  if (!state && repos.length === 0) return null
  return `${state}:${repos.join(",")}`
}

/** Reflect live GitHub OAuth status so resolved prompts stop pinning activity notes. */
export const reportGitHubOAuthConnected = (connected: boolean): void => {
  setGitHubOAuthConnected(connected)
}

/** Mark one GitHub App installation/configuration prompt as acted on in this session. */
export const markGitHubAccessActionTaken = (
  prompt: Record<string, unknown>,
  toolCallId?: string
): void => {
  const key = githubAccessPromptKey(prompt, toolCallId)
  if (!key) return
  setResolvedGitHubPromptKeys((prev) => {
    if (prev.has(key)) return prev
    const next = new Set(prev)
    next.add(key)
    return next
  })
}

export const resetGitHubAccessResolutionForTests = (): void => {
  setGitHubOAuthConnected(false)
  setResolvedGitHubPromptKeys(new Set<string>())
}

/**
 * Whether a tool result is an interactive card that may still need the
 * person: any interactive kind whose recorded status is absent or not
 * settled. Unknown status reads as unresolved, so the card stays visible.
 */
export const isUnresolvedInteractiveResult = (
  output: unknown,
  toolCallId?: string
): boolean => {
  let record = getInteractiveToolResultRecord(output)
  if (!record) return false
  if (record.kind === "workflow_authoring_proposal") {
    const proposal = record.proposal
    if (!proposal || typeof proposal !== "object" || Array.isArray(proposal))
      return true
    record = proposal as Record<string, unknown>
  }
  const status = record.status
  if (LIFECYCLE_APPROVAL_KINDS.has(record.kind as string)) {
    return !status || status === "awaiting_approval"
  }
  if (record.kind === "github_access_prompt") {
    if (
      typeof status === "string" &&
      GITHUB_PROMPT_SETTLED_STATUSES.has(status)
    ) {
      return false
    }
    const state = typeof record.state === "string" ? record.state : ""
    if (GITHUB_OAUTH_PROMPT_STATES.has(state) && githubOAuthConnected()) {
      return false
    }
    const key = githubAccessPromptKey(record, toolCallId)
    if (key && resolvedGitHubPromptKeys().has(key)) {
      return false
    }
    return true
  }
  return !(typeof status === "string" && SETTLED_STATUSES.has(status))
}
