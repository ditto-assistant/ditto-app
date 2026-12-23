import type {
  ConnectorPlatform,
  TranscriptMessage,
} from "@/lib/connectorTranscript"

/**
 * Connected-chat read tools (`discord_read_messages`,
 * `telegram_search_messages`, `slack_personal_read_messages`, ...) return a
 * page of messages. Shown as a JSON "Result" inside the tool row, that page is
 * hard to read; this turns it into the same transcript bubbles a synced
 * connector conversation already uses, so the row's disclosure shows the
 * conversation instead of its encoding.
 *
 * The platform comes from the tool's name prefix, and the page from its
 * shape, so any connector tool that returns messages gets this without a
 * per-tool branch. Anything that does not look like a message page returns
 * null and keeps the generic JSON result.
 */

const TOOL_PREFIXES: readonly [string, ConnectorPlatform][] = [
  ["discord_", "discord"],
  ["telegram_", "telegram"],
  ["slack_", "slack"],
  ["whatsapp_", "whatsapp"],
  ["groupme_", "groupme"],
  ["google_messages_", "googlemessages"],
]

export interface ConnectorToolMessages {
  platform: ConnectorPlatform
  messages: TranscriptMessage[]
}

function platformForTool(name: string): ConnectorPlatform | null {
  for (const [prefix, platform] of TOOL_PREFIXES) {
    if (name.startsWith(prefix)) return platform
  }
  return null
}

function stringField(
  record: Record<string, unknown>,
  ...keys: string[]
): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

export function parseConnectorToolMessages(
  toolName: string,
  output: unknown
): ConnectorToolMessages | null {
  const platform = platformForTool(toolName)
  if (!platform || !output || typeof output !== "object") return null
  const record = output as Record<string, unknown>
  const rows = Array.isArray(record.messages)
    ? record.messages
    : Array.isArray(record.matches)
      ? record.matches
      : null
  if (!rows?.length) return null

  const messages: TranscriptMessage[] = []
  // Pages arrive newest first; a transcript reads oldest first.
  for (const row of [...rows].reverse()) {
    if (!row || typeof row !== "object") return null
    const item = row as Record<string, unknown>
    if (typeof item.text !== "string") return null
    const text = item.text.trim()
    if (!text) continue
    const speaker = stringField(item, "sender_name", "senderName", "author")
    const previous = messages.at(-1)
    messages.push({
      speaker,
      text,
      continuation: !!previous && !!speaker && previous.speaker === speaker,
    })
  }
  return messages.length ? { platform, messages } : null
}
