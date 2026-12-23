import { InAppBrowser } from "@capacitor/inappbrowser"
import type { ChatOpenTarget } from "@/api/sendPresentation"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"

export type ChatAppProvider =
  | "discord"
  | "telegram"
  | "whatsapp"
  | "googlemessages"
  | "slack"
  | "groupme"
  | "teamsnap"

export const CHAT_APP_DISPLAY_NAMES: Readonly<Record<ChatAppProvider, string>> =
  {
    discord: "Discord",
    telegram: "Telegram",
    whatsapp: "WhatsApp",
    googlemessages: "Google Messages",
    slack: "Slack",
    groupme: "GroupMe",
    teamsnap: "TeamSnap",
  }

export interface ResolvedChatAppLink {
  provider: ChatAppProvider
  appName: string
  /** Native app deep link when supported for this object. */
  deepLink?: string
  /** HTTPS web fallback URL when supported for this object. */
  webUrl?: string
}

export interface ResolveChatAppLinkInput {
  provider?: string | null
  toolName?: string | null
  openTarget?: ChatOpenTarget | null
  destinationKind?: string | null
  arguments?: Record<string, unknown> | null
  result?: unknown
}

const DISCORD_SNOWFLAKE = /^\d{5,25}$/
const SLACK_TEAM_ID = /^[TE][A-Z0-9]{4,32}$/
const SLACK_CONV_ID = /^[CDG][A-Z0-9]{4,32}$/
const TELEGRAM_NUMERIC = /^\d{1,20}$/
const TELEGRAM_USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/
const WHATSAPP_DIGITS = /^\d{7,15}$/
const GROUPME_ID = /^\d{1,25}$/
const POSITIVE_INT = /^[1-9]\d{0,18}$/

// Strict per-provider deep-link allowlists (never allow arbitrary schemes or
// unvalidated parameters).
const ALLOWED_DEEP_LINK: Readonly<Record<ChatAppProvider, RegExp | null>> = {
  discord:
    /^discord:\/\/(?:discord\.com|-)\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?(?:\/\d{5,25})?$/,
  slack: /^slack:\/\/channel\?team=[TE][A-Z0-9]{4,32}&id=[CG][A-Z0-9]{4,32}$/,
  telegram:
    /^tg:\/\/(?:privatepost\?channel=\d{1,20}&post=\d{1,20}|user\?id=\d{1,20}|resolve\?domain=[A-Za-z][A-Za-z0-9_]{3,31}(?:&post=\d{1,20})?)$/,
  whatsapp: /^whatsapp:\/\/send\?phone=\d{7,15}$/,
  googlemessages: null,
  groupme: null,
  teamsnap: null,
}

const ALLOWED_WEB_HOSTS: Readonly<
  Record<ChatAppProvider, ReadonlySet<string>>
> = {
  discord: new Set(["discord.com"]),
  slack: new Set(["app.slack.com", "slack.com"]),
  telegram: new Set(["t.me", "web.telegram.org"]),
  whatsapp: new Set(["wa.me"]),
  googlemessages: new Set(["messages.google.com"]),
  groupme: new Set(["web.groupme.com"]),
  teamsnap: new Set(["go.teamsnap.com"]),
}

const TOOL_PREFIX_PROVIDERS: readonly [string, ChatAppProvider][] = [
  ["discord_", "discord"],
  ["telegram_", "telegram"],
  ["whatsapp_", "whatsapp"],
  ["google_messages_", "googlemessages"],
  ["slack_", "slack"],
  ["groupme_", "groupme"],
  ["teamsnap_", "teamsnap"],
]

export function normalizeChatAppProvider(
  provider?: string | null,
  toolName?: string | null
): ChatAppProvider | null {
  const raw = provider?.trim().toLowerCase()
  if (
    raw &&
    Object.prototype.hasOwnProperty.call(CHAT_APP_DISPLAY_NAMES, raw)
  ) {
    return raw as ChatAppProvider
  }
  if (raw === "google_messages" || raw === "google-messages") {
    return "googlemessages"
  }
  const normalizedTool = toolName?.trim().toLowerCase() ?? ""
  for (const [prefix, mapped] of TOOL_PREFIX_PROVIDERS) {
    if (normalizedTool.startsWith(prefix)) return mapped
  }
  return null
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isValidDeepLink(
  provider: ChatAppProvider,
  url: string | null | undefined
): string | undefined {
  const trimmed = url?.trim()
  if (!trimmed || hasControlChar(trimmed)) return undefined
  const pattern = ALLOWED_DEEP_LINK[provider]
  if (!pattern) return undefined
  return pattern.test(trimmed) ? trimmed : undefined
}

function isValidWebUrl(
  provider: ChatAppProvider,
  url: string | null | undefined
): string | undefined {
  const trimmed = url?.trim()
  if (!trimmed || hasControlChar(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:") return undefined
    if (parsed.username || parsed.password) return undefined
    const host = parsed.hostname.toLowerCase()
    if (!ALLOWED_WEB_HOSTS[provider].has(host)) {
      return undefined
    }
    const safeDestination = (() => {
      switch (provider) {
        case "discord":
          return (
            !parsed.search &&
            !parsed.hash &&
            /^\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?(?:\/\d{5,25})?$/.test(
              parsed.pathname
            )
          )
        case "slack":
          return (
            parsed.hash === "" &&
            ((host === "app.slack.com" &&
              !parsed.search &&
              /^\/client\/[TE][A-Z0-9]{4,32}\/[CDG][A-Z0-9]{4,32}$/.test(
                parsed.pathname
              )) ||
              (host === "slack.com" &&
                parsed.pathname === "/app_redirect" &&
                /^\?channel=[CDG][A-Z0-9]{4,32}$/.test(parsed.search)))
          )
        case "telegram":
          return (
            (host === "t.me" &&
              !parsed.search &&
              !parsed.hash &&
              /^\/(?:[A-Za-z][A-Za-z0-9_]{3,31}(?:\/\d{1,20})?|c\/\d{1,20}\/\d{1,20})$/.test(
                parsed.pathname
              )) ||
            (host === "web.telegram.org" &&
              !parsed.search &&
              parsed.pathname === "/a/" &&
              /^#-?(?:100)?\d{1,20}$/.test(parsed.hash))
          )
        case "whatsapp":
          return (
            !parsed.search &&
            !parsed.hash &&
            /^\/\d{7,15}$/.test(parsed.pathname)
          )
        case "googlemessages":
          return (
            !parsed.search &&
            !parsed.hash &&
            /^\/web\/conversations\/[^/?#]+$/.test(parsed.pathname)
          )
        case "groupme":
          return (
            !parsed.search &&
            !parsed.hash &&
            /^\/chats\/\d{1,25}$/.test(parsed.pathname)
          )
        case "teamsnap":
          return (
            !parsed.search &&
            !parsed.hash &&
            /^\/\d{1,19}\/messages\/forum_topics(?:\/\d{1,19})?$/.test(
              parsed.pathname
            )
          )
      }
    })()
    if (!safeDestination) return undefined
    return parsed.href
  } catch {
    return undefined
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function readStringField(
  records: ReadonlyArray<Record<string, unknown> | undefined>,
  keys: readonly string[]
): string {
  for (const record of records) {
    if (!record) continue
    for (const key of keys) {
      const value = record[key]
      if (typeof value === "string" && value.trim()) return value.trim()
      if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
        return String(value)
    }
  }
  return ""
}

function unwrapResultRecords(
  result: unknown
): ReadonlyArray<Record<string, unknown> | undefined> {
  const top = asRecord(result)
  if (!top) return []
  return [
    top,
    asRecord(top.data),
    asRecord(top.result),
    asRecord(top.message),
    asRecord(top.topic),
  ]
}

function cleanGoogleMessagesId(raw: string): string {
  let id = raw.trim()
  if (id.startsWith("desktop:")) {
    const parts = id.split(":")
    if (parts.length < 3) return ""
    id = parts.slice(2).join(":").trim()
  }
  if (!id || id.length > 128) return ""
  if (hasControlChar(id) || /[\s/?#\\]/.test(id)) return ""
  return id
}

function parseWhatsAppPhoneDigits(raw: string): string {
  const trimmed = raw.trim()
  const at = trimmed.indexOf("@")
  if (at <= 0) return ""
  const domain = trimmed.slice(at + 1).toLowerCase()
  if (domain !== "s.whatsapp.net") return ""
  const local = trimmed.slice(0, at)
  const colon = local.indexOf(":")
  const digits = colon >= 0 ? local.slice(0, colon) : local
  return WHATSAPP_DIGITS.test(digits) ? digits : ""
}

/**
 * Resolves the native deep link and HTTPS web fallback URL for a chat app card
 * from server-supplied `openTarget` metadata and/or tool arguments/results.
 * Returns null when no valid URL can be constructed so callers hide the button.
 */
export function resolveChatAppLink(
  input: ResolveChatAppLinkInput
): ResolvedChatAppLink | null {
  const provider = normalizeChatAppProvider(input.provider, input.toolName)
  if (!provider) return null

  const target = input.openTarget ?? undefined
  const args = input.arguments ?? undefined
  const resultRecords = unwrapResultRecords(input.result)
  const allRecords: ReadonlyArray<Record<string, unknown> | undefined> = [
    args,
    ...resultRecords,
  ]

  let deepLink = isValidDeepLink(provider, target?.deepLink)
  let webUrl = isValidWebUrl(provider, target?.webUrl)

  if (!deepLink && !webUrl) {
    switch (provider) {
      case "discord": {
        const channelId =
          target?.channelId?.trim() ||
          readStringField(allRecords, ["channel_id", "channelId"])
        const guildId =
          target?.guildId?.trim() ||
          readStringField(allRecords, ["guild_id", "guildId"])
        const destKind = input.destinationKind?.trim().toLowerCase()
        const isDM = destKind === "dm" || destKind === "group"
        if (DISCORD_SNOWFLAKE.test(channelId)) {
          const guildSegment = isDM
            ? "@me"
            : DISCORD_SNOWFLAKE.test(guildId)
              ? guildId
              : ""
          if (guildSegment) {
            const path = `channels/${guildSegment}/${channelId}`
            deepLink = `discord://discord.com/${path}`
            webUrl = `https://discord.com/${path}`
          }
        }
        break
      }
      case "slack": {
        const channelId =
          target?.channelId?.trim() ||
          readStringField(allRecords, ["channel_id", "channelId", "channel"])
        const teamId =
          target?.teamId?.trim() ||
          readStringField(allRecords, ["team_id", "teamId", "team"])
        if (SLACK_CONV_ID.test(channelId)) {
          if (SLACK_TEAM_ID.test(teamId)) {
            if (!channelId.startsWith("D")) {
              deepLink = `slack://channel?team=${teamId}&id=${channelId}`
            }
            webUrl = `https://app.slack.com/client/${teamId}/${channelId}`
          } else {
            webUrl = `https://slack.com/app_redirect?channel=${encodeURIComponent(channelId)}`
          }
        }
        break
      }
      case "telegram": {
        const readTelegramId = (keys: readonly string[]): string => {
          for (const record of allRecords) {
            if (!record) continue
            for (const key of keys) {
              const value = record[key]
              if (typeof value === "string" && value.trim()) return value.trim()
              if (
                typeof value === "number" &&
                Number.isSafeInteger(value) &&
                value !== 0
              )
                return String(value)
            }
          }
          return ""
        }
        const username = readStringField(allRecords, ["username"]).replace(
          /^@/,
          ""
        )
        const rawChannelId =
          target?.channelId?.trim() ||
          readTelegramId(["channel_id", "channelId"])
        const rawChatId =
          target?.groupId?.trim() || readTelegramId(["chat_id", "chatId"])
        const chatIsChannel = /^-100\d{1,20}$/.test(rawChatId)
        const channelId = /^-100\d{1,20}$/.test(rawChannelId)
          ? rawChannelId.slice(4)
          : rawChannelId || (chatIsChannel ? rawChatId.slice(4) : "")
        const messageId =
          target?.messageId?.trim() ||
          readTelegramId(["message_id", "messageId"])
        const validMessageId = TELEGRAM_NUMERIC.test(messageId) ? messageId : ""
        const userId =
          target?.conversationId?.trim() ||
          readTelegramId(["user_id", "userId"])
        const groupId = chatIsChannel
          ? ""
          : /^-\d{1,20}$/.test(rawChatId)
            ? rawChatId.slice(1)
            : rawChatId

        if (TELEGRAM_USERNAME.test(username)) {
          deepLink = validMessageId
            ? `tg://resolve?domain=${username}&post=${validMessageId}`
            : `tg://resolve?domain=${username}`
          webUrl = validMessageId
            ? `https://t.me/${username}/${validMessageId}`
            : `https://t.me/${username}`
        } else if (TELEGRAM_NUMERIC.test(channelId)) {
          webUrl = `https://web.telegram.org/a/#-100${channelId}`
        } else if (TELEGRAM_NUMERIC.test(userId)) {
          deepLink = `tg://user?id=${userId}`
          webUrl = `https://web.telegram.org/a/#${userId}`
        } else if (TELEGRAM_NUMERIC.test(groupId)) {
          webUrl = `https://web.telegram.org/a/#-${groupId}`
        }
        break
      }
      case "whatsapp": {
        const jid = readStringField(allRecords, [
          "jid",
          "thread_id",
          "chat_jid",
        ])
        const digits = parseWhatsAppPhoneDigits(jid)
        if (digits) {
          deepLink = `whatsapp://send?phone=${digits}`
          webUrl = `https://wa.me/${digits}`
        }
        break
      }
      case "googlemessages": {
        const rawId =
          target?.conversationId?.trim() ||
          readStringField(allRecords, [
            "conversation_id",
            "conversationId",
            "channel_id",
            "channelId",
          ])
        const convId = cleanGoogleMessagesId(rawId)
        if (convId) {
          webUrl = `https://messages.google.com/web/conversations/${encodeURIComponent(convId)}`
        }
        break
      }
      case "groupme": {
        const groupId =
          target?.groupId?.trim() ||
          readStringField(allRecords, ["group_id", "groupId"])
        if (GROUPME_ID.test(groupId)) {
          webUrl = `https://web.groupme.com/chats/${groupId}`
        }
        break
      }
      case "teamsnap": {
        const teamId =
          target?.teamId?.trim() ||
          readStringField(allRecords, ["team_id", "teamId"])
        const topicId =
          target?.forumTopicId?.trim() ||
          readStringField(allRecords, ["forum_topic_id", "forumTopicId"])
        if (POSITIVE_INT.test(teamId)) {
          webUrl = POSITIVE_INT.test(topicId)
            ? `https://go.teamsnap.com/${teamId}/messages/forum_topics/${topicId}`
            : `https://go.teamsnap.com/${teamId}/messages/forum_topics`
        }
        break
      }
    }
  }

  deepLink = isValidDeepLink(provider, deepLink)
  webUrl = isValidWebUrl(provider, webUrl)
  if (!deepLink && !webUrl) return null

  return {
    provider,
    appName: CHAT_APP_DISPLAY_NAMES[provider],
    deepLink,
    webUrl,
  }
}

/**
 * Selects the anchor `href` for the current platform:
 * - Electron Desktop prefers the native custom-scheme deep link (falling back
 *   to the web URL when no desktop handler is registered).
 * - Capacitor native mobile and Web browsers prefer the HTTPS web URL (on iOS
 *   and Android, `@capacitor/inappbrowser` 4.0.0 rejects non-http(s) schemes
 *   while HTTPS links trigger Universal Links / App Links directly into the
 *   installed app and fall back to the browser otherwise).
 */
export function preferredChatAppHref(target: ResolvedChatAppLink): string {
  if (isDesktopApp()) {
    return target.deepLink ?? target.webUrl ?? ""
  }
  return target.webUrl ?? target.deepLink ?? ""
}

/**
 * Opens a resolved chat app target in view-only mode (never sends or approves).
 * - Electron Desktop tries the native deep link first and falls back to the
 *   HTTPS web URL if the app is not installed.
 * - Capacitor native mobile opens the HTTPS web URL in the external system
 *   handler (`InAppBrowser.openInExternalBrowser`), which triggers Universal
 *   Links / App Links into the installed native app and opens the web client
 *   otherwise.
 * - Web browsers open the HTTPS web URL in a new tab with `noopener,noreferrer`.
 */
export async function openChatAppLink(
  target: ResolvedChatAppLink
): Promise<boolean> {
  if (isDesktopApp()) {
    if (target.deepLink) {
      try {
        const res = await window.dittoDesktop?.openExternal(target.deepLink)
        if (res?.ok) return true
      } catch {
        // Fall through to web fallback.
      }
    }
    if (target.webUrl) {
      try {
        const res = await window.dittoDesktop?.openExternal(target.webUrl)
        return res?.ok === true
      } catch {
        return false
      }
    }
    return false
  }

  if (isNativePlatform()) {
    if (target.webUrl) {
      try {
        await InAppBrowser.openInExternalBrowser({ url: target.webUrl })
        return true
      } catch {
        return false
      }
    }
    return false
  }

  const url = target.webUrl ?? target.deepLink
  if (!url) return false
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer")
    return true
  }
  return false
}
