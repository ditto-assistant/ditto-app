import { z } from "zod"

const PeerPartySchema = z.object({
  kind: z.string(),
  address: z.string(),
  name: z.string(),
  username: z.string().optional(),
})

const DiscordAuthorSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  username: z.string().optional(),
})

const DiscordMessageSchema = z.object({
  author: DiscordAuthorSchema,
  messageID: z.string().optional(),
  threadID: z.string().optional(),
  /** Where a watched message was posted, with its "#". */
  channelName: z.string().optional(),
  netuid: z.number().optional(),
  timestamp: z.string().optional(),
  mentionedSubnet: z.boolean().optional(),
  replyTo: z
    .object({
      author: DiscordAuthorSchema.optional(),
      messageID: z.string().optional(),
      snippet: z.string().optional(),
    })
    .optional(),
  content: z.string(),
  /** `url` is as Discord sent it: check it before making it a link. */
  attachments: z
    .array(z.object({ name: z.string(), url: z.string().optional() }))
    .optional(),
})

/**
 * What the Bittensor Discord gateway delivered to wake an agent: a subnet
 * channel's batch or a community watch alert. Everything in `messages` was
 * written by channel members.
 */
export const DiscordEventSchema = z.object({
  kind: z.enum(["subnet_webhook", "community_watch"]),
  connectionID: z.string().optional(),
  netuid: z.number().optional(),
  channelID: z.string().optional(),
  /** With its "#". */
  channelName: z.string().optional(),
  threadID: z.string().optional(),
  /** Without its "@". */
  mentionRole: z.string().optional(),
  watchLabel: z.string().optional(),
  topic: z.string().optional(),
  instructions: z.string().optional(),
  /** Busy channels a watch could not read in full. */
  gaps: z.array(z.string()).optional(),
  /** Messages the delivery reported; `messages` can hold fewer. */
  totalCount: z.number(),
  messages: z.array(DiscordMessageSchema),
  /** The bounded feed shortened this copy; the pair read has it whole. */
  partial: z.boolean().optional(),
})
export type DiscordEvent = z.infer<typeof DiscordEventSchema>
export type DiscordEventMessage = DiscordEvent["messages"][number]

/** Server-owned provenance. Never read from input parts or caller metadata. */
export const MessageContextSchema = z
  .object({
    peerMessage: z
      .object({
        messageID: z.string().min(1),
        threadID: z.string(),
        replyToMessageID: z.string().optional(),
        sender: PeerPartySchema,
        recipient: PeerPartySchema,
        subject: z.string().optional(),
        crossAccount: z.boolean(),
        relayAnswer: z.boolean(),
      })
      .optional(),
    discordEvent: DiscordEventSchema.optional(),
  })
  .refine((context) => !!context.peerMessage || !!context.discordEvent)

export type MessageContext = z.infer<typeof MessageContextSchema>
