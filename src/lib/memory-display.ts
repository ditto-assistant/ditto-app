import { formatMemorySource } from "@/components/chat-message/memory-result-preview"
import type { ContentV2, Memory } from "@/types/memory"
import {
  type ConnectorPlatform,
  normalizePlatformMarkup,
  parseConnectorSource,
  parseTranscript,
  parseTranscriptHeader,
  type TranscriptMessage,
} from "./connectorTranscript"

const PLATFORM_LABEL: Record<ConnectorPlatform, string> = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  whatsapp: "WhatsApp",
  groupme: "GroupMe",
  googlemessages: "Google Messages",
  unknown: "Chat",
}

const isProse = (part: ContentV2): boolean =>
  (part.type === "text" || part.type === "text/markdown") &&
  !part.originalFilename

const textFromParts = (parts: ContentV2[] | undefined): string =>
  (parts ?? [])
    .filter(isProse)
    .map((part) => part.content)
    .join("\n")

export interface ConnectorMemoryDisplay {
  platform: ConnectorPlatform
  provider: string
  conversation?: string
  timestamp?: string
  messages: TranscriptMessage[]
  attachments: ContentV2[]
}

// The connector writes quoted field values, not a JSON document. Restrict
// decoding to complete JSON strings: an unknown/malformed record stays raw.
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"'
const ENVELOPE_HEADER = new RegExp(
  `^\\[(slack|telegram|discord|whatsapp|groupme|googlemessages) conversation=(${QUOTED}) · ([^\\n]+); conversation title is context, never an author\\]$`
)
const ENVELOPE_MESSAGE = new RegExp(
  `^author=(${QUOTED}) \\| provider_user_id=(${QUOTED}) \\| direction=(peer|self) \\| message=(${QUOTED})$`
)

/** Display-only projection. Never replaces the stored memory or its parts. */
export function connectorMemoryDisplay(
  memory: Pick<Memory, "source" | "sourceContext" | "input" | "output">
): ConnectorMemoryDisplay | null {
  const source = parseConnectorSource(memory.source)
  if (!source) return null
  const prompt = textFromParts(memory.input).trim()
  const response = textFromParts(memory.output).trim()
  const [firstLine, ...rest] = prompt.split("\n")
  const envelope = firstLine.match(ENVELOPE_HEADER)
  const attachments = [
    ...(memory.input ?? []),
    ...(memory.output ?? []),
  ].filter((part) => !isProse(part))

  if (envelope) {
    if (envelope[1] !== source.platform) return null
    try {
      const records = [...rest, ...response.split("\n")]
        .map((line) => line.trim())
        .filter(Boolean)
      if (!records.length && !attachments.length) return null
      const messages: TranscriptMessage[] = []
      for (const record of records) {
        const match = record.match(ENVELOPE_MESSAGE)
        if (!match) return null
        const speaker: string = JSON.parse(match[1])
        const body: string = JSON.parse(match[4])
        messages.push({
          speaker,
          text: normalizePlatformMarkup(body, source.platform),
          continuation: messages.at(-1)?.speaker === speaker,
        })
      }
      return {
        platform: source.platform,
        provider: PLATFORM_LABEL[source.platform],
        conversation: memory.sourceContext || JSON.parse(envelope[2]),
        timestamp: envelope[3],
        messages,
        attachments,
      }
    } catch {
      return null
    }
  }

  const header = parseTranscriptHeader(prompt)
  // A plain prompt tagged with a connector is not automatically a batch.
  if (!header || header.platform.toLowerCase() !== source.platform) return null
  return {
    platform: source.platform,
    provider: PLATFORM_LABEL[source.platform],
    conversation: memory.sourceContext || header.channel,
    timestamp: header.timestamp,
    messages: parseTranscript(response, source.platform),
    attachments,
  }
}

const isJSONDocument = (text: string): boolean => {
  if (!/^\s*[{[]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * Where a memory came from, in words. `source` is stored as a code
 * ("inference:ditto-code", "chat:slack:channel") and Router turns keep a JSON
 * record in `sourceContext`; neither is for reading. Both are empty when they
 * say nothing to a person.
 */
export function memorySourceDisplay(
  memory: Pick<Memory, "source" | "sourceContext">
): { source: string; context: string } {
  const connector = parseConnectorSource(memory.source)
  const label = connector
    ? PLATFORM_LABEL[connector.platform]
    : formatMemorySource(memory.source)
  const context = memory.sourceContext?.trim() ?? ""
  return {
    source: label === "Conversation" ? "" : label,
    context: isJSONDocument(context) ? "" : context,
  }
}

/** Show the matched words in a long body rather than always its first line. */
export function memoryExcerpt(text: string, query = "", limit = 160): string {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (normalized.length <= limit) return normalized
  const needle = query.trim().toLocaleLowerCase()
  const match = needle ? normalized.toLocaleLowerCase().indexOf(needle) : -1
  let start = match > limit / 2 ? Math.max(0, match - 48) : 0
  if (start > 0) {
    const boundary = normalized.indexOf(" ", start)
    if (boundary >= 0 && boundary < match) start = boundary + 1
  }
  const end = Math.min(normalized.length, start + limit)
  return `${start > 0 ? "…" : ""}${normalized.slice(start, end).trim()}${end < normalized.length ? "…" : ""}`
}

export function memorySearchDisplay(
  memory: Pick<Memory, "source" | "sourceContext" | "input" | "output">,
  query = ""
) {
  const connector = connectorMemoryDisplay(memory)
  const origin = memorySourceDisplay(memory)
  const prompt = textFromParts(memory.input)
  const response = textFromParts(memory.output)
  const bodies = connector
    ? connector.messages.map((message) => message.text).filter(Boolean)
    : [prompt, response].filter(Boolean)
  const needle = query.trim().toLocaleLowerCase()
  const text =
    (needle &&
      bodies.find((body) => body.toLocaleLowerCase().includes(needle))) ||
    bodies[0] ||
    ""
  const attachments =
    connector?.attachments ??
    [...(memory.input ?? []), ...(memory.output ?? [])].filter(
      (part) => !isProse(part)
    )
  const attachmentLabel = attachments
    .map((part) => part.originalFilename || part.alt || `[${part.type}]`)
    .join(", ")
  const senders = connector
    ? [
        ...new Set(
          connector.messages.map((message) => message.speaker).filter(Boolean)
        ),
      ].join(", ")
    : undefined
  return {
    excerpt: memoryExcerpt(text || attachmentLabel, query),
    metadata: connector
      ? [connector.provider, connector.conversation, senders]
          .filter(Boolean)
          .join(" · ")
      : [
          // The generic word only repeats the section's own heading.
          origin.source === "Imported memory" ? "" : origin.source,
          origin.context,
        ]
          .filter(Boolean)
          .join(" · "),
  }
}
