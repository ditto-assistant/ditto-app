const DISCORD_ORIGIN = "mcp"
const DISCORD_PLATFORM = "bittensor-discord"
const DISCORD_GATEWAY_CLIENT = "ditto-subnet-discord-gateway"

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/**
 * Whether delivery metadata carries the gateway's marker. `sentFrom.client` on
 * its own is a name any MCP client can announce, so it counts only on the
 * gateway's own surface, which the server sets.
 */
const isDiscordDeliveryMetadata = (metadata: unknown): boolean => {
  const record = asRecord(metadata)
  if (!record) return false
  const sentFrom = asRecord(record.sentFrom)
  return (
    record.subnetDiscordWebhook === true ||
    asRecord(record.requestContext)?.platform === DISCORD_PLATFORM ||
    (sentFrom?.client === DISCORD_GATEWAY_CLIENT &&
      sentFrom.surface === DISCORD_PLATFORM)
  )
}

/** Whether a turn was delivered by the Discord gateway. Never reads the text. */
export const isDiscordWebhookTurn = (turn: {
  messageOrigin?: string
  metadata?: unknown
}): boolean =>
  turn.messageOrigin === DISCORD_ORIGIN &&
  isDiscordDeliveryMetadata(turn.metadata)
