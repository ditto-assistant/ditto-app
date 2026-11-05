import type {
  ConnectorPlatform,
  TranscriptMessage,
} from "@/lib/connectorTranscript"

/**
 * A bot exchange the agent already handled in a chat platform (backend
 * `chatplatform.persistExchange`, DITTO-2216): someone mentioned or messaged
 * the agent's Discord bot and it replied there. The pair lives in the agent's
 * own chat so the owner can see what it did, but neither half is something
 * the owner said or asked, so the feed folds the whole pair into one
 * collapsed row and shows the exchange only when it is expanded.
 *
 * Only the server-owned `messageOrigin` selects this row; there is no text
 * fallback, because a typed message must never be able to pass itself off as
 * bot activity.
 */
export const CHAT_PLATFORM_ORIGIN = "chat_platform"

export interface ChatPlatformActivity {
  platform: ConnectorPlatform
  /** True for a direct message to the bot; false for a channel mention. */
  direct: boolean
  /** The exchange as the source platform showed it: their message, the reply. */
  messages: TranscriptMessage[]
}

/** Display name the reply bubble carries; it is also the "own" side. */
export const CHAT_PLATFORM_AGENT_SPEAKER = "Ditto"

function platformFor(source?: string): ConnectorPlatform {
  return source?.trim().toLowerCase() === "discord" ? "discord" : "unknown"
}

/** The activity row for a chat-platform pair, or null for any other pair. */
export function chatPlatformActivity(pair: {
  messageOrigin?: string
  source?: string
  sourceContext?: string
  prompt: string
  response: string
}): ChatPlatformActivity | null {
  if (pair.messageOrigin !== CHAT_PLATFORM_ORIGIN) return null
  const messages: TranscriptMessage[] = []
  if (pair.prompt.trim()) {
    messages.push({ speaker: "", text: pair.prompt, continuation: false })
  }
  if (pair.response.trim()) {
    messages.push({
      speaker: CHAT_PLATFORM_AGENT_SPEAKER,
      text: pair.response,
      continuation: false,
    })
  }
  return {
    platform: platformFor(pair.source),
    direct: /direct message$/i.test(pair.sourceContext?.trim() ?? ""),
    messages,
  }
}
