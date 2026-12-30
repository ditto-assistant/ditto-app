import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { PeerPriceSchema } from "@/lib/peerPrice"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { Result } from "@/types/common"

/**
 * "Talk to this agent" (DITTO-2183): a signed-in person messages another
 * account's published agent from the app. The backend checks access, holds
 * the agent's fee and a turn deposit on the visitor's account, and relays the
 * agent's answer back into this conversation.
 */

/** The agent a talk link opens when it names no address. */
export const DEFAULT_PEER_ADDRESS = "agent_main"

/** How long a 32 KB message may be, in UTF-8 bytes. */
export const PEER_MESSAGE_MAX_BYTES = 32 * 1024

export const PeerAgentPriceSchema = PeerPriceSchema.extend({
  /** Why this price applies: "public", "friend" or "own". */
  via: z.string().optional().default("public"),
})

export const PeerTalkAgentSchema = z.object({
  handle: z.string(),
  username: z.string(),
  address: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  own: z.boolean().optional().default(false),
  price: PeerAgentPriceSchema,
  /** Held before each answer and trued up to its real cost afterwards. */
  turn_deposit: PeerPriceSchema,
  /** What the owner wrote about what this agent may share ("" = nothing). */
  shared_note: z.string().optional().default(""),
  /** As ownerAccountAnswers on a shared agent (src/api/agentShares.ts). */
  owner_account_answers: z.boolean().optional().default(true),
})
export type PeerTalkAgent = z.infer<typeof PeerTalkAgentSchema>

export const PeerTalkAgentResponseSchema = z.object({
  agent: PeerTalkAgentSchema,
})

const PeerPartySchema = z.object({
  handle: z.string(),
  address: z.string(),
  name: z.string().optional().default(""),
  kind: z.string().optional().default(""),
})

/**
 * Message statuses the backend sends. Kept as a string on the schema so a
 * status added later still parses; the app only acts on these.
 */
export type PeerMessageStatus =
  | "delivered"
  | "agent_answering"
  | "answered"
  | "held"
  | "failed"
  | "read"

export const PeerTalkMessageSchema = z.object({
  message_id: z.string(),
  thread_id: z.string(),
  reply_to: z.string().nullish(),
  direction: z.enum(["sent", "received"]),
  status: z.string(),
  body: z.string(),
  sent_at: z.coerce.date(),
  from: PeerPartySchema,
  to: PeerPartySchema,
  fee_credits: z.number().int().nonnegative().optional().default(0),
})
export type PeerTalkMessage = z.infer<typeof PeerTalkMessageSchema>

export const PeerTalkMessagesResponseSchema = z.object({
  messages: z.array(PeerTalkMessageSchema),
})

export const PeerTalkSendResponseSchema = z.object({
  message: PeerTalkMessageSchema,
})

/** The username in a talk link: "@peyton" and "peyton" both read "peyton". */
export function peerUsername(handle: string): string {
  return handle.trim().replace(/^@/, "")
}

/** The API path for one agent, from the /talk/@username/address route. */
export function peerTalkPath(handle: string, address: string): string {
  return `/api/v5/peer/agents/${encodeURIComponent(peerUsername(handle))}/${encodeURIComponent(address || DEFAULT_PEER_ADDRESS)}`
}

export function sendPeerTalkMessage(
  handle: string,
  address: string,
  body: string,
  clientMessageID: string,
  /** The fee on screen; the backend refuses to charge more. */
  maxFeeCredits: number
): Promise<Result<z.infer<typeof PeerTalkSendResponseSchema>>> {
  return fetchDittoAPI(
    `${peerTalkPath(handle, address)}/messages`,
    PeerTalkSendResponseSchema,
    {
      method: "POST",
      body: {
        body,
        client_message_id: clientMessageID,
        max_fee_credits: maxFeeCredits,
      },
    }
  )
}

/**
 * Whether the agent's answer to the latest message is still on its way: the
 * last message is one the visitor sent, and it neither failed nor was held.
 * The contract's stop rule: stop once the last message is `received`, or the
 * last sent one is `failed`/`held`.
 */
export function awaitingPeerAnswer(
  messages: readonly Pick<PeerTalkMessage, "direction" | "status">[]
): boolean {
  const last = messages.at(-1)
  return (
    !!last &&
    last.direction === "sent" &&
    last.status !== "failed" &&
    last.status !== "held"
  )
}

/** How often the conversation is re-read while the agent is answering. */
export const PEER_TALK_POLL_MS = 2000
/** Polling for one answer stops after this long; the page offers a refresh. */
export const PEER_TALK_POLL_CAP_MS = 3 * 60 * 1000

/**
 * The refetch interval for the conversation: poll every 2s while an answer
 * is awaited, and stop when it arrives, the send failed or was held, or the
 * wait for this message passed the 3-minute cap. `waitingSince` is when the
 * page started waiting for the current last message.
 */
export function peerTalkPollInterval(
  messages: readonly Pick<PeerTalkMessage, "direction" | "status">[],
  waitingSince: number | undefined,
  now: number
): number | false {
  if (!awaitingPeerAnswer(messages)) return false
  if (waitingSince !== undefined && now - waitingSince >= PEER_TALK_POLL_CAP_MS)
    return false
  return PEER_TALK_POLL_MS
}

/** UTF-8 size of a message body, for the 32 KB limit. */
export function peerMessageBytes(body: string): number {
  return new TextEncoder().encode(body).length
}

/**
 * What a talk-page failure means for the page. Read from the backend's code
 * and status only, never its message text.
 */
export type PeerTalkFailure =
  | "insufficient_credits"
  | "unavailable"
  | "inbox_disabled"
  | "fee_changed"
  | "rate_limited"
  | "invalid"
  | "other"

export function peerTalkFailure(error: unknown): PeerTalkFailure {
  const code = getErrorCode(error)
  const status = getErrorStatus(error)
  if (code === "peer_insufficient_credits") return "insufficient_credits"
  // Private, closed and missing agents all read the same: never say which.
  if (code === "peer_agent_not_found" || status === 404) return "unavailable"
  if (code === "peer_inbox_disabled") return "inbox_disabled"
  if (code === "peer_fee_changed") return "fee_changed"
  if (code === "peer_rate_limited" || status === 429) return "rate_limited"
  if (code === "peer_message_invalid") return "invalid"
  if (status === 402) return "insufficient_credits"
  return "other"
}
