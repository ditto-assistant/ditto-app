import { z } from "zod"
import { DiscordAuthorSchema } from "@/api/discord"

/**
 * The Discord bring-your-own-bot setup, inline in the chat (DITTO-2381).
 *
 * Drawn from the discord_bot_setup tool's result. The setup itself (the
 * Application ID field, the masked token field, invite, connect, the endpoint
 * URL) is the same panel as Connectors → Discord, loaded only when a card is
 * drawn, so nothing about it weighs on the chat until it is needed. Nothing
 * typed into it is sent to the chat.
 */
export const DiscordBotSetupCardSchema = z
  .object({
    kind: z.literal("discord_bot_setup"),
    version: z.string(),
    author: DiscordAuthorSchema.extend({ name: z.string() }).optional(),
  })
  .passthrough()
