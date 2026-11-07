import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * "Talk to this agent" (DITTO-2183): a person messages another account's
 * public agent, or a friend's agent opened to them, from the app. The backend
 * (pkg/mcp peer inbox) checks access, charges the agent's fee and the turn to
 * the sender, and relays the agent's answer back into this conversation.
 */

export const PeerPriceSchema = z.object({
  fee_credits: z.number().int().nonnegative(),
  fee_usd: z.string(),
  fee_label: z.string(),
  via: z.string().default(""),
})
export type PeerPrice = z.infer<typeof PeerPriceSchema>

export const PeerTalkAgentSchema = z.object({
  handle: z.string(),
  username: z.string(),
  address: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  own: z.boolean().default(false),
  price: PeerPriceSchema.optional(),
})
export type PeerTalkAgent = z.infer<typeof PeerTalkAgentSchema>

export const PeerTalkAgentResponseSchema = z.object({
  agent: PeerTalkAgentSchema,
})

const PeerPartySchema = z.object({
  handle: z.string(),
  address: z.string(),
  name: z.string().default(""),
  kind: z.string().default(""),
})

export const PeerTalkMessageSchema = z.object({
  message_id: z.string(),
  thread_id: z.string(),
  reply_to: z.string().optional(),
  direction: z.enum(["sent", "received"]),
  status: z.string(),
  body: z.string(),
  sent_at: z.coerce.date(),
  from: PeerPartySchema,
  to: PeerPartySchema,
})
export type PeerTalkMessage = z.infer<typeof PeerTalkMessageSchema>

export const PeerTalkMessagesResponseSchema = z.object({
  messages: z.array(PeerTalkMessageSchema),
})

const PeerTalkSendResponseSchema = z.object({
  message: PeerTalkMessageSchema,
})

/** The API path for one agent, from the /talk/@username/address route. */
export function peerTalkPath(handle: string, address: string): string {
  const username = handle.replace(/^@/, "")
  return `/api/v5/peer/agents/${encodeURIComponent(username)}/${encodeURIComponent(address)}`
}

export function sendPeerTalkMessage(
  handle: string,
  address: string,
  body: string,
  clientMessageID: string
): Promise<Result<z.infer<typeof PeerTalkSendResponseSchema>>> {
  return fetchDittoAPI(
    `${peerTalkPath(handle, address)}/messages`,
    PeerTalkSendResponseSchema,
    {
      method: "POST",
      body: { body, client_message_id: clientMessageID },
    }
  )
}

/**
 * Whether the agent's answer to the latest message is still on its way: the
 * last message is one the viewer sent, and it neither failed nor was held.
 */
export function awaitingPeerAnswer(messages: readonly PeerTalkMessage[]) {
  const last = messages.at(-1)
  return (
    !!last &&
    last.direction === "sent" &&
    last.status !== "failed" &&
    last.status !== "held"
  )
}
