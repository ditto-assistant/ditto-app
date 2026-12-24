import { Lexer, Marked, type Token } from "marked"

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

export type ConnectorPlatform =
  | "slack"
  | "telegram"
  | "discord"
  | "whatsapp"
  | "groupme"
  | "googlemessages"
  | "unknown"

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

const PLATFORMS: readonly ConnectorPlatform[] = [
  "slack",
  "telegram",
  "discord",
  "whatsapp",
  "groupme",
  "googlemessages",
]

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

// Slack only escapes these three characters in retrieved message text.
const decodeSlackText = (text: string): string =>
  text.replace(/&(amp|lt|gt);/g, (entity) =>
    entity === "&amp;" ? "&" : entity === "&lt;" ? "<" : ">"
  )

// Entity labels are literal text, not a second source of Markdown or HTML.
const escapeMarkdownLabel = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/[\\`*_{}[\]()<>#!|]/g, "\\$&")
    .replace(/\r?\n/g, " ")

function formatDiscordTimestampToken(
  unixSeconds: number,
  style?: string
): string {
  const date = new Date(unixSeconds * 1000)
  if (!Number.isFinite(date.getTime())) return ""
  try {
    switch (style) {
      case "t":
        return new Intl.DateTimeFormat(undefined, {
          hour: "numeric",
          minute: "2-digit",
        }).format(date)
      case "T":
        return new Intl.DateTimeFormat(undefined, {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
        }).format(date)
      case "d":
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(date)
      case "D":
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "long",
          day: "numeric",
        }).format(date)
      case "F":
        return new Intl.DateTimeFormat(undefined, {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(date)
      case "R": {
        const diffSec = Math.round((date.getTime() - Date.now()) / 1000)
        const abs = Math.abs(diffSec)
        if (typeof Intl.RelativeTimeFormat === "function") {
          const rtf = new Intl.RelativeTimeFormat(undefined, {
            numeric: "auto",
          })
          if (abs < 60) return rtf.format(diffSec, "second")
          if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute")
          if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour")
          if (abs < 2592000)
            return rtf.format(Math.round(diffSec / 86400), "day")
          if (abs < 31536000)
            return rtf.format(Math.round(diffSec / 2592000), "month")
          return rtf.format(Math.round(diffSec / 31536000), "year")
        }
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(date)
      }
      case "f":
      default:
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(date)
    }
  } catch {
    return date.toISOString()
  }
}

function platformEntity(
  entity: string,
  platform: string,
  mentionNames?: Readonly<Record<string, string>>
): string {
  if (platform === "slack") {
    const mention = entity.match(/^<([@#])([A-Z][A-Z0-9]*)(?:\|([^>]*))?>$/)
    if (mention) {
      const resolved =
        mention[1] === "@" ? mentionNames?.[mention[2]] : undefined
      const label = mention[3]
        ? decodeSlackText(mention[3])
        : resolved?.trim() || mention[2]
      return `${mention[1]}${escapeMarkdownLabel(label)}`
    }
    const broadcast = entity.match(/^<!(here|channel|everyone)>$/)
    if (broadcast) return `@${broadcast[1]}`
    const group = entity.match(/^<!subteam\^([A-Z0-9]+)(?:\|([^>]*))?>$/)
    if (group) {
      const label = decodeSlackText(group[2] || group[1]).replace(/^@/, "")
      return `@${escapeMarkdownLabel(label)}`
    }
    const link = entity.match(
      /^<((?:https?:\/\/|mailto:)[^|>]+)(?:\|([^>]*))?>$/i
    )
    if (link) {
      const destination = decodeSlackText(link[1])
      // Never promote malformed URLs, controls or unsupported schemes into links.
      try {
        const url = new URL(destination)
        if (
          !/^(https?:|mailto:)$/.test(url.protocol) ||
          [...destination].some((char) => {
            const code = char.charCodeAt(0)
            return code <= 32 || code === 127
          })
        ) {
          return entity
        }
      } catch {
        return entity
      }
      const href = destination.replace(
        /[<>\\"]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
      )
      const label = decodeSlackText(link[2] || link[1])
      return `[${escapeMarkdownLabel(label)}](<${href.replace(/&/g, "&amp;")}>)`
    }
  }
  if (platform === "discord") {
    const user = entity.match(/^<@!?(\d+)>$/)
    if (user) {
      const resolved = mentionNames?.[user[1]]?.trim()
      return `@${escapeMarkdownLabel(resolved || user[1])}`
    }
    const role = entity.match(/^<@&(\d+)>$/)
    if (role) return `@role:${role[1]}`
    const channel = entity.match(/^<#(\d+)>$/)
    if (channel) return `#${channel[1]}`
    const emoji = entity.match(/^<a?:([A-Za-z0-9_]+):\d+>$/)
    if (emoji) return escapeMarkdownLabel(`:${emoji[1]}:`)
    const ts = entity.match(/^<t:(-?\d{1,12})(?::([tTdDfFR]))?>$/)
    if (ts) {
      const formatted = formatDiscordTimestampToken(Number(ts[1]), ts[2])
      if (formatted) return escapeMarkdownLabel(formatted)
    }
  }
  return entity
}

// An isolated lexer recognizes complete platform entities before punctuation
// inside their labels can be interpreted as Markdown. It never renders HTML.
const connectorMarkdown = new Marked({
  extensions: [
    {
      name: "connectorEntity",
      level: "inline",
      start: (source) => source.indexOf("<"),
      tokenizer(source) {
        const match = source.match(
          /^<(?:t:-?\d{1,12}(?::[tTdDfFR])?|(?:[@#!]|a?:|https?:\/\/|mailto:)[^<>\n]*)>/i
        )
        if (match) return { type: "connectorEntity", raw: match[0] }
      },
    },
  ],
})

function normalizeInlineMarkup(
  text: string,
  platform: string,
  mentionNames?: Readonly<Record<string, string>>
): string {
  const normalizeToken = (token: Token): string => {
    if (token.type === "connectorEntity")
      return platformEntity(token.raw, platform, mentionNames)
    // Preserve the original delimiters while visiting formatted text. Links,
    // images, HTML, escapes and code spans remain opaque to this formatter.
    if (
      token.type === "strong" ||
      token.type === "em" ||
      token.type === "del"
    ) {
      const width =
        token.type === "strong" ||
        (token.type === "del" && token.raw.startsWith("~~"))
          ? 2
          : 1
      const content = normalizeInlineMarkup(
        token.raw.slice(width, -width),
        platform,
        mentionNames
      )
      // Slack mrkdwn uses one asterisk for bold and one tilde for strike.
      if (platform === "slack" && token.type === "em" && token.raw[0] === "*") {
        return `**${content}**`
      }
      return token.raw.slice(0, width) + content + token.raw.slice(-width)
    }
    return token.raw
  }
  return Lexer.lexInline(text, connectorMarkdown.defaults)
    .map(normalizeToken)
    .join("")
}

type CodeFence = { marker: string; length: number }

function nextCodeFence(
  line: string,
  fence: CodeFence | undefined
): CodeFence | undefined {
  // Also recognize fences nested in a quoted message or list item.
  const marker = line.match(
    /^(?: {0,3}> ?)* {0,3}(?:[-+*] |\d+[.)] )?(`{3,}|~{3,})([^\n]*)/
  )
  if (fence) {
    return marker &&
      marker[1][0] === fence.marker &&
      marker[1].length >= fence.length &&
      !marker[2].trim()
      ? undefined
      : fence
  }
  if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
    return { marker: marker[1][0], length: marker[1].length }
  }
}

/**
 * Convert known provider entities to Markdown before the sanitized renderer.
 * Slack links retain both their label and destination; unresolved references
 * retain IDs. Discord custom emoji keep their supplied name, not invented art.
 * Telegram entities are separate API metadata absent from our text payload;
 * Telegram and unknown-provider text therefore retain their original Markdown.
 */
export function normalizePlatformMarkup(
  text: string,
  platform: string,
  mentionNames?: Readonly<Record<string, string>>
): string {
  if (platform !== "slack" && platform !== "discord") return text
  let result = ""
  let prose = ""
  let fence: CodeFence | undefined
  const flush = () => {
    result += normalizeInlineMarkup(prose, platform, mentionNames)
    prose = ""
  }
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const nextFence = nextCodeFence(line, fence)
    if (fence || nextFence) {
      flush()
      result += line
    } else if (/^(?: {4}|\t)|^ {0,3}\[[^\]\n]+\]:/.test(line)) {
      flush()
      result += line
    } else {
      prose += line
    }
    fence = nextFence
  }
  flush()
  return result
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
  let fence: CodeFence | undefined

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
    const match = fence ? null : line.match(SPEAKER_LINE)
    if (match && looksLikeSpeaker(match[1])) {
      flush()
      current = { speaker: match[1].trim(), lines: [match[2]] }
      fence = nextCodeFence(match[2], fence)
      continue
    }
    fence = nextCodeFence(line, fence)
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
