import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/** A decision a person made on a card the agent was waiting on. */
export type ChatCardDecision =
  | "approved"
  | "rejected"
  | "dismissed"
  | "submitted"
  | "applied"
  | "failed"
  | "unknown"
  /**
   * A provider key card's key was saved (DITTO-2731), or a login card's login
   * (FB-128); those cards' only decision.
   */
  | "saved"

export type ChatCardOutcome = {
  /** The card's envelope kind (composio_action_proposal, feedback_proposal…). */
  kind: string
  decision: ChatCardDecision
  /** What was decided, in words, for the chat marker. */
  title?: string
  /** The chat the card is in. */
  sessionId: string
  kgId?: string
  /**
   * The key store provider a provider key card saved a key for, and the
   * card's binding to it. The backend accepts only the provider the card was
   * put up for, checks that key is saved, and names the provider itself.
   */
  provider?: string
  binding?: string
  /**
   * The site a login card was put up for and the vault name its login was
   * saved under (FB-128), with the card's binding. The backend accepts only
   * the card's own site, checks the vault holds that login for it, and names
   * it itself. Never a username, password or code.
   */
  host?: string
  login?: string
  /**
   * The suggested team an agent_roster card shows (FB-1). The backend reads
   * which of its agents exist from the roster itself and names them.
   */
  rosterId?: string
}

const AcceptedSchema = z.object({ status: z.string() }).passthrough()

/**
 * Tell the backend the person decided on a card, once the decision has
 * landed in the card's own store. It starts the agent's next turn in that
 * chat (backend `SetChatCardOutcome` → `core.ResumeAfterApproval`,
 * DITTO-2468), so the agent carries on without anyone typing "continue". It
 * authorizes nothing, and repeating it for the same card is a no-op.
 */
export function reportChatCardOutcome(
  userId: string,
  toolCallId: string,
  outcome: ChatCardOutcome
): Promise<Result<z.infer<typeof AcceptedSchema>>> {
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/chat-cards/${encodeURIComponent(toolCallId)}/outcome`,
    AcceptedSchema,
    { method: "POST", body: outcome }
  )
}
