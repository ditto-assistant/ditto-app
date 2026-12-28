import { z } from "zod"

export const SUBNET_DISCORD_SETUP_TOOL = "subnet_discord_setup"

export const SubnetDiscordCardAuthorSchema = z.object({
  agentId: z.string(),
  kgId: z.string().optional(),
  name: z.string().optional(),
})

/**
 * The Bittensor Subnet Discord Gateway setup card, inline in chat.
 *
 * Drawn strictly from the `subnet_discord_setup` tool's result (origin-verified
 * by the server). Reuses the same `BittensorDiscordPanel` as Settings -> Apps ->
 * Bittensor Subnet Discord, loaded lazily only when a card is drawn.
 */
export const SubnetDiscordSetupCardSchema = z
  .object({
    kind: z.literal("subnet_discord_setup"),
    version: z.string(),
    netuid: z.number().int().min(0).max(65535).optional(),
    author: SubnetDiscordCardAuthorSchema.optional(),
  })
  .passthrough()
