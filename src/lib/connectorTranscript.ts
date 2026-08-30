/**
 * Chat-connector transcripts.
 *
 * The Slack/Telegram connectors ingest a *group* of platform messages as a
 * single memory pair: the user side is a synthetic header
 * (`[slack · #frontend · 2026-08-06 21:44]`) and the assistant side is a
 * newline-delimited transcript:
 *
 *     Priya Raman: do you have a link for the launch page?
 *     Marcus Webb: <https://example.com|https://example.com>
 *     Jordan Avery: It needs the launch-week banner variant
 *
 * Rendered as markdown that collapses into one undifferentiated wall of text.
 * This module turns it back into discrete messages so the UI can show each one
 * in its own bubble, the way it looked on the platform it came from.
 */

export type ConnectorPlatform = "slack" | "telegram" | "discord" | "unknown"

export interface ConnectorSource {
  platform: ConnectorPlatform
  /** e.g. "channel", "dm", "group" — whatever the connector tagged it with. */
  scope?: string
}

export interface TranscriptMessage {
  /** Display name exactly as the platform recorded it. */
  speaker: string
  /** Message body, platform markup already normalized. */
  text: string
  /**
   * True when this message continues the previous one from the same speaker.
   * Both Slack and Telegram hide the repeated name and tighten the gap in
   * that case; mirroring it is most of what makes a transcript read natively.
   */
  continuation: boolean
}

const PLATFORMS: readonly ConnectorPlatform[] = ["slack", "telegram", "discord"]

/**
 * Parse a connector source tag like `chat:slack:channel`.
 * Returns null for anything that is not a chat-connector source, which is the
 * signal to fall back to normal markdown rendering.
 */
export function parseConnectorSource(
  source: string | undefined
): ConnectorSource | null {
  if (!source) return null
  const parts = source.split(":")
  if (parts[0] !== "chat" || parts.length < 2) return null
  const raw = parts[1]?.toLowerCase() ?? ""
  const platform = (PLATFORMS as readonly string[]).includes(raw)
    ? (raw as ConnectorPlatform)
    : "unknown"
  return { platform, scope: parts[2] || undefined }
}

// A speaker line is `Name: body`. Names are short and free of the punctuation
// that would show up in prose, which is what keeps a colon inside a sentence
// ("Latest status on V2: 1) ...") from being misread as a new speaker.
const SPEAKER_LINE = /^([^\s:][^:\n]{0,63}?):\s(.*)$/

// Rejects candidates whose "name" is really sentence text. Real display names
// are a handful of words; they do not contain sentence punctuation, and they
// do not end in a word that makes the colon a list/label separator.
function looksLikeSpeaker(name: string): boolean {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 48) return false
  if (/[.!?,;(){}[\]<>|]/.test(trimmed)) return false
  // "Latest status on V2" is 4 words but ends a sentence-like clause; real
  // names top out around 4 tokens (First Middle Last, or a handle).
  const words = trimmed.split(/\s+/)
  if (words.length > 4) return false
  // A leading digit means it is almost certainly an enumerated line ("1) x: y").
  if (/^\d/.test(trimmed)) return false
  return true
}

/**
 * Slack wraps entities in angle brackets. Normalize the ones that would
 * otherwise render as noise:
 *   `<https://x|label>` → `label`
 *   `<https://x>`       → `https://x`
 *   `<@U123>`           → `@U123`
 *   `<#C123|general>`   → `#general`
 * Telegram and Discord send plain text, so this is a no-op for them.
 */
export function normalizePlatformMarkup(
  text: string,
  platform: ConnectorPlatform
): string {
  if (platform !== "slack") return text
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]+))?>/g, (_m, id, label) =>
      label ? `@${label}` : `@${id}`
    )
    .replace(/<#([A-Z0-9]+)(?:\|([^>]+))?>/g, (_m, id, label) =>
      label ? `#${label}` : `#${id}`
    )
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, (_m, _url, label) => label)
    .replace(/<(https?:\/\/[^|>]+)>/g, (_m, url) => url)
}

/**
 * Split a transcript blob into individual messages.
 *
 * Lines that do not start a new speaker are appended to the message in
 * progress, so multi-line messages survive intact. Leading text with no
 * speaker at all is returned as a single unattributed message rather than
 * being dropped.
 */
export function parseTranscript(
  raw: string | undefined,
  platform: ConnectorPlatform = "unknown"
): TranscriptMessage[] {
  const body = (raw ?? "").trim()
  if (!body) return []

  const out: TranscriptMessage[] = []
  let current: { speaker: string; lines: string[] } | null = null

  const flush = () => {
    if (!current) return
    const text = current.lines.join("\n").trim()
    if (text || current.speaker) {
      const prev = out[out.length - 1]
      out.push({
        speaker: current.speaker,
        text: normalizePlatformMarkup(text, platform),
        continuation: !!prev && prev.speaker === current.speaker,
      })
    }
    current = null
  }

  for (const line of body.split("\n")) {
    const match = line.match(SPEAKER_LINE)
    if (match && looksLikeSpeaker(match[1])) {
      flush()
      current = { speaker: match[1].trim(), lines: [match[2]] }
      continue
    }
    if (current) {
      current.lines.push(line)
      continue
    }
    // Text before any speaker line — keep it rather than silently dropping.
    current = { speaker: "", lines: [line] }
  }
  flush()

  return out.filter((m) => m.text.length > 0 || m.speaker.length > 0)
}

/**
 * The synthetic user-side header the connectors write, e.g.
 * `[slack · #frontend · 2026-08-06 21:44]`. Parsed so the UI can present it as
 * a channel chip instead of literal bracket text.
 */
export interface TranscriptHeader {
  platform: string
  channel?: string
  timestamp?: string
}

export function parseTranscriptHeader(
  raw: string | undefined
): TranscriptHeader | null {
  const match = (raw ?? "").trim().match(/^\[([^\]]+)\]$/)
  if (!match) return null
  const parts = match[1]
    .split("·")
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return null
  return {
    platform: parts[0],
    channel: parts[1],
    timestamp: parts[2],
  }
}

// Stable per-speaker accent so the same person keeps the same colour across a
// transcript (and across re-renders) without threading a palette through props.
// Slack and Telegram both colour-code display names this way.
const SPEAKER_ACCENTS = 6

export function speakerAccent(speaker: string): number {
  let hash = 0
  for (let i = 0; i < speaker.length; i++) {
    hash = (hash * 31 + speaker.charCodeAt(i)) >>> 0
  }
  return hash % SPEAKER_ACCENTS
}

export function speakerInitials(speaker: string): string {
  const words = speaker.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return "?"
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}
