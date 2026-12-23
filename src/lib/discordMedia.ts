import type { Session } from "@/api/sessions"

const DISCORD_CDN_HOSTS = new Set([
  "cdn.discordapp.com",
  "media.discordapp.net",
])

/**
 * Reports whether a URL is a safe HTTPS Discord CDN asset (`cdn.discordapp.com`
 * or `media.discordapp.net`, with no embedded credentials). Safe to render
 * directly in `<img src>` without forwarding Ditto auth headers.
 */
export function isSafeDiscordCDNURL(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== "string") return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return false
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol === "https:" &&
      DISCORD_CDN_HOSTS.has(parsed.hostname.toLowerCase()) &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

export function safeDiscordCDNURL(raw: string | undefined | null): string {
  return isSafeDiscordCDNURL(raw) ? raw!.trim() : ""
}

export function discordChannelPrefix(kind: string | undefined): string {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "dm":
    case "direct":
    case "group-dm":
    case "group":
      return ""
    case "announcement":
      return "📢"
    case "thread":
      return "↳"
    default:
      return "#"
  }
}

export function isDiscordDirectKind(kind: string | undefined): boolean {
  const normalized = (kind ?? "").trim().toLowerCase()
  return (
    normalized === "dm" ||
    normalized === "direct" ||
    normalized === "group-dm" ||
    normalized === "group"
  )
}

export function discordServerInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return "?"
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase()
}

/**
 * Formats a compact Discord account chip label matching Ditto Desktop's
 * `localAccountShortLabel` (`@handle` when available, otherwise display name).
 */
export function discordAccountShortLabel(
  label?: string | null,
  handle?: string | null,
  fallbackId?: string | null
): string {
  const cleanHandle = (handle ?? "").trim().replace(/^@/, "")
  if (cleanHandle) return `@${cleanHandle}`
  const cleanLabel = (label ?? "").trim()
  if (cleanLabel) {
    const parenMatch = cleanLabel.match(/\(@([^()\s]+)\)\s*$/)
    if (parenMatch?.[1]) return `@${parenMatch[1]}`
    return cleanLabel
  }
  return (fallbackId ?? "").trim()
}

export type DiscordSessionDisplay = {
  /** Channel or DM name with redundant ` · Guild` suffix and leading `#` trimmed. */
  title: string
  guildId: string
  guildName: string
  guildAvatarUrl: string
  threadKind: string
  avatarUrl: string
  parentId: string
  parentName: string
  topic: string
  accountId: string
  accountLabel: string
  channelId: string
  isDesktopSynced: boolean
  isDirect: boolean
}

const metaString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : ""

/**
 * Extracts normalized display identity for a cloud Discord session, matching
 * Ditto Desktop's channel bar and directory even for older sessions synced
 * before rich catalog metadata existed.
 */
export function parseDiscordSessionDisplay(
  session: Pick<Session, "id" | "title" | "metadata">
): DiscordSessionDisplay {
  const meta = session.metadata
  const isDesktopSynced = metaString(meta?.source) === "desktop-local"
  const rawKind = (
    metaString(meta?.connectorThreadKind) ||
    metaString(meta?.threadKind) ||
    "channel"
  ).toLowerCase()
  const rawTitle = (session.title || metaString(meta?.chat) || "").trim()
  let guildName = metaString(meta?.guildName)
  let title = rawTitle

  // Catalog sync appends ` · <GuildName>` to the flat session title for
  // generic search/recents lists. Split it back out so Discord surfaces can
  // show the clean channel name alongside a structured server pill.
  if (guildName) {
    const suffix = ` · ${guildName}`
    if (title.endsWith(suffix)) {
      title = title.slice(0, -suffix.length).trim()
    }
  } else if (!isDiscordDirectKind(rawKind) && metaString(meta?.guildId)) {
    const sep = title.lastIndexOf(" · ")
    if (sep > 0 && sep + 3 < title.length) {
      guildName = title.slice(sep + 3).trim()
      title = title.slice(0, sep).trim()
    }
  }

  const isDirect = isDiscordDirectKind(rawKind) && !guildName
  if (!isDirect && title.startsWith("#")) {
    title = title.slice(1).trim()
  }

  return {
    title: title || rawTitle || "Discord chat",
    guildId: metaString(meta?.guildId),
    guildName,
    guildAvatarUrl: safeDiscordCDNURL(metaString(meta?.guildAvatarUrl)),
    threadKind: rawKind,
    avatarUrl: safeDiscordCDNURL(metaString(meta?.avatarUrl)),
    parentId: metaString(meta?.parentId),
    parentName: metaString(meta?.parentName).replace(/^#/, ""),
    topic: metaString(meta?.topic),
    accountId:
      metaString(meta?.desktopAccountId) || metaString(meta?.accountId),
    accountLabel: metaString(meta?.desktopAccountLabel),
    channelId: metaString(meta?.desktopChannelId),
    isDesktopSynced,
    isDirect,
  }
}
