import { z } from "zod"

const PeerPartySchema = z.object({
  kind: z.string(),
  address: z.string(),
  name: z.string(),
  username: z.string().optional(),
})

/** Server-owned provenance. Never read from input parts or caller metadata. */
export const MessageContextSchema = z.object({
  peerMessage: z.object({
    messageID: z.string().min(1),
    threadID: z.string(),
    replyToMessageID: z.string().optional(),
    sender: PeerPartySchema,
    recipient: PeerPartySchema,
    subject: z.string().optional(),
    crossAccount: z.boolean(),
    relayAnswer: z.boolean(),
  }),
})

export type MessageContext = z.infer<typeof MessageContextSchema>
