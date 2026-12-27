export type LocalService =
  | "discord"
  | "telegram"
  | "imessage"
  | "slack"
  | "googlemessages"
  | "linkedin"
// Messages and local Slack Desktop cache exist only on macOS; the main process
// also refuses them elsewhere.
export const localServices: LocalService[] =
  typeof window !== "undefined" && window.dittoDesktop?.channels
    ? [
        "discord",
        "telegram",
        "googlemessages",
        "linkedin",
        ...(/Mac/i.test(navigator.userAgent)
          ? (["imessage", "slack"] as const)
          : []),
      ]
    : []
export const localServiceName = (service: LocalService) =>
  ({
    discord: "Discord",
    telegram: "Telegram",
    imessage: "iMessage",
    slack: "Slack",
    googlemessages: "Google Messages",
    linkedin: "LinkedIn",
  })[service]

export interface LocalParticipant {
  id?: string
  displayName?: string
  handle?: string
  avatarUrl?: string
  isSelf?: boolean
  isBot?: boolean
}

export interface LocalReaction {
  emoji?: string
  customEmojiId?: string
  customEmojiName?: string
  animated?: boolean
  emojiUrl?: string
  count: number
  byMe: boolean
}

export interface LocalEmbedField {
  name?: string
  value?: string
  inline?: boolean
}

export interface LocalEmbed {
  type?: string
  title?: string
  description?: string
  url?: string
  authorName?: string
  footerText?: string
  imageUrl?: string
  imageProxyUrl?: string
  thumbnailUrl?: string
  thumbnailProxyUrl?: string
  videoUrl?: string
  videoProxyUrl?: string
  color?: number
  fields?: LocalEmbedField[]
}

export interface LocalSticker {
  id: string
  name?: string
  formatType?: number
  url?: string
}

export interface LocalAttachment {
  id?: string
  filename?: string
  contentType?: string
  size?: number
  url?: string
  proxyUrl?: string
  localPath?: string
  downloadedOnDisk?: boolean
  width?: number
  height?: number
  description?: string
  durationSecs?: number
  flags?: number
}

export interface LocalGuildEmoji {
  id: string
  name: string
  animated?: boolean
  url: string
  guildId?: string
  guildName?: string
}

export interface LocalConversation {
  id: string
  pairingMethod?: "google" | "qr" | "web"
  readOnly?: boolean
  accountId?: string
  title: string
  kind: string
  topic?: string
  avatarUrl?: string
  guildId?: string
  guildName?: string
  guildAvatarUrl?: string
  guildPosition?: number
  guildMemberCount?: number
  categoryId?: string
  categoryName?: string
  categoryPosition?: number
  parentId?: string
  parentName?: string
  position?: number
  handle?: string
  lastMessageId?: string
  latestMessageAt?: string
  lastReadMessageId?: string
  mentionCount?: number
  hasUnread?: boolean
  nsfw?: boolean
  archived?: boolean
  cachedMessageCount?: number
  rateLimitPerUser?: number
  participants?: LocalParticipant[]
}

export interface DiscordChannelNode {
  channel: LocalConversation
  threads: LocalConversation[]
}

export interface DiscordCategoryGroup {
  categoryId: string
  categoryName: string
  categoryPosition: number
  channels: DiscordChannelNode[]
}

export interface DiscordServerGroup {
  guildId: string
  accountId?: string
  guildName: string
  guildAvatarUrl: string
  guildPosition: number
  unreadCount: number
  mentionCount: number
  channelCount: number
  pinnedChannels: DiscordChannelNode[]
  categories: DiscordCategoryGroup[]
}

export interface DiscordDirectory {
  directMessages: LocalConversation[]
  servers: DiscordServerGroup[]
  totalCount: number
}

export type DiscordPinnedChannelResolver = (
  guildId: string,
  accountId?: string
) => readonly string[]

export type DiscordServerOrderResolver = (
  guildId: string,
  accountId?: string
) => number

export function discordConversationURLs(conversation: LocalConversation) {
  if (!/^\d{5,25}$/.test(conversation.id)) return undefined
  const isDM = conversation.kind === "direct" || conversation.kind === "group"
  if (!isDM && !/^\d{5,25}$/.test(conversation.guildId ?? "")) return undefined
  const guild = isDM ? "@me" : conversation.guildId!
  const path = `channels/${guild}/${conversation.id}`
  return { app: `discord://-/${path}`, web: `https://discord.com/${path}` }
}
export interface LocalAccountUser {
  id?: string
  displayName?: string
  handle?: string
  avatarUrl?: string
}
export interface LocalAccountStatus {
  accountId: string
  connected: boolean
  user?: LocalAccountUser
  detail?: string
}
export interface LocalStatus {
  connected: boolean
  readOnly?: boolean
  permissionDenied?: boolean
  reason?: string
  installKind?: string
  permissionRequired?: string
  configured?: boolean
  restoring?: boolean
  downloading?: boolean
  loginPending?: boolean
  reconnectRequired?: boolean
  /** Google Messages is still paired, but its page can't be read right now. */
  unreadable?: boolean
  /** Machine mode: the computer holds a session this account is not granted. */
  grantRequired?: boolean
  reconnectReason?: string
  addAccountPending?: boolean
  multiAccountSupported?: boolean
  multiAccountEnabled?: boolean
  sendInDitto?: boolean
  pairingEmoji?: string
  pairingMethod?: "google" | "qr" | "web"
  qrDataUrl?: string
  qrExpiresAt?: string
  captchaExpiresAt?: string
  rateLimitWarning?: string
  detail?: string
  user?: LocalAccountUser
  accounts?: LocalAccountStatus[]
  stats?: {
    workspaces: number
    channels: number
    messages: number
    files: number
    downloadedFiles: number
  }
}
export function connectedLocalAccounts(
  status?: LocalStatus
): LocalAccountStatus[] {
  if (!status || !status.connected) return []
  if (Array.isArray(status.accounts)) {
    return status.accounts.filter(
      (acct) =>
        acct && acct.connected && Boolean(acct.accountId || acct.user?.id)
    )
  }
  if (status.user?.id) {
    return [
      {
        accountId: status.user.id,
        connected: true,
        user: status.user,
        detail: status.detail,
      },
    ]
  }
  return []
}
export function localAccountLabel(
  account?: LocalAccountStatus | LocalAccountUser | null
): string {
  if (!account) return ""
  const user: LocalAccountUser | undefined =
    "accountId" in account ? account.user : account
  const fallbackId = "accountId" in account ? account.accountId : user?.id || ""
  const displayName = user?.displayName?.trim() || ""
  const handle = user?.handle?.trim() || ""
  if (
    displayName &&
    handle &&
    displayName.toLowerCase() !== handle.toLowerCase()
  ) {
    return `${displayName} (@${handle})`
  }
  if (displayName) return displayName
  if (handle) return `@${handle}`
  return fallbackId
}
export function localAccountShortLabel(
  account?: LocalAccountStatus | LocalAccountUser | null
): string {
  if (!account) return ""
  const user: LocalAccountUser | undefined =
    "accountId" in account ? account.user : account
  const fallbackId = "accountId" in account ? account.accountId : user?.id || ""
  const handle = user?.handle?.trim() || ""
  if (handle) return `@${handle}`
  return user?.displayName?.trim() || fallbackId
}
export interface LocalMessage {
  id: string
  accountId?: string
  channelId?: string
  guildId?: string
  content?: string
  timestamp: string
  editedAt?: string
  replyToId?: string
  replyToAuthor?: string
  replyToContent?: string
  threadId?: string
  threadName?: string
  pinned?: boolean
  nonce?: string
  hasMoreOlder?: boolean
  author?: LocalParticipant
  attachments?: LocalAttachment[]
  stickers?: LocalSticker[]
  reactions?: LocalReaction[]
  embeds?: LocalEmbed[]
  mentions?: LocalParticipant[]
}
export interface LocalSelection {
  service: LocalService
  conversation?: LocalConversation
}
// Local identifiers never enter cloud session APIs or collide with provider ids.
export const localSessionID = (
  service: LocalService,
  id: string,
  accountId?: string
) =>
  accountId
    ? `desktop-local:${service}:acct:${encodeURIComponent(accountId)}:${encodeURIComponent(id)}`
    : `desktop-local:${service}:${encodeURIComponent(id)}`
export const isLocalSessionID = (id: string) => id.startsWith("desktop-local:")
/** The parts `localSessionID` joined, or null for any other id. */
export function parseLocalSessionID(
  id: string
): { service: string; conversationID: string; accountId?: string } | null {
  if (!isLocalSessionID(id)) return null
  const parts = id.split(":").slice(1)
  try {
    if (parts.length === 2)
      return { service: parts[0], conversationID: decodeURIComponent(parts[1]) }
    if (parts.length === 4 && parts[1] === "acct")
      return {
        service: parts[0],
        accountId: decodeURIComponent(parts[2]),
        conversationID: decodeURIComponent(parts[3]),
      }
  } catch {
    // Not an id this app wrote.
  }
  return null
}
export const localMessagePrefix = (
  service: LocalService,
  conversationID: string,
  accountId?: string
) => `${localSessionID(service, conversationID, accountId)}:message:`

export function extractLocalMessageId(
  service: LocalService,
  conversationID: string,
  value: string,
  accountId?: string
): string {
  const prefix = localMessagePrefix(service, conversationID, accountId)
  if (value.startsWith(prefix)) return value.slice(prefix.length)
  if (accountId) {
    const legacy = localMessagePrefix(service, conversationID)
    if (value.startsWith(legacy)) return value.slice(legacy.length)
  }
  return value
}

export const localError = (error: unknown) =>
  String(error instanceof Error ? error.message : error).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ""
  )
export const canSendLocally = (
  selection: LocalSelection,
  status?: LocalStatus
) =>
  !!selection.conversation &&
  !selection.conversation.readOnly &&
  !(selection.service === "googlemessages" && status?.readOnly) &&
  selection.service !== "slack" &&
  (selection.service !== "imessage" ||
    (selection.conversation.kind === "direct" &&
      !!selection.conversation.handle))

const safeRemoteURL = (url?: string) =>
  /^https:\/\//i.test(url ?? "") ? url! : ""
const safeLocalAttachmentURL = (url?: string, service?: LocalService) => {
  const raw = (url ?? "").trim()
  if (/^https:\/\//i.test(raw)) return raw
  if (
    service === "googlemessages" &&
    raw.startsWith("local-media://googlemessages/")
  ) {
    return raw
  }
  return ""
}
const timestamp = (value: string) => {
  // SQLite's iMessage timestamps are UTC without an explicit offset.
  const normalized = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)
    ? value.replace(" ", "T") + "Z"
    : value
  return Number.isFinite(Date.parse(normalized))
    ? normalized
    : "1970-01-01T00:00:00Z"
}

function compareSnowflakeDesc(a?: string, b?: string): number {
  const left = a ?? ""
  const right = b ?? ""
  if (left === right) return 0
  if (!left) return 1
  if (!right) return -1
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    if (left.length !== right.length) return right.length - left.length
    return left < right ? 1 : -1
  }
  return right.localeCompare(left)
}

function compareActivityDesc(
  a: LocalConversation,
  b: LocalConversation
): number {
  if (a.lastMessageId && b.lastMessageId) {
    const diff = compareSnowflakeDesc(a.lastMessageId, b.lastMessageId)
    if (diff !== 0) return diff
  }
  const ta = Date.parse(a.latestMessageAt || "") || 0
  const tb = Date.parse(b.latestMessageAt || "") || 0
  if (ta !== tb) return tb - ta
  return (a.title || "").localeCompare(b.title || "", undefined, {
    sensitivity: "base",
  })
}

/**
 * Organizes flat Discord conversations into Direct Messages (newest first)
 * and Servers -> Categories -> Channels -> nested active Threads.
 */
export function organizeDiscordDirectory(
  rows: readonly LocalConversation[],
  search = "",
  resolvePinnedIds?: DiscordPinnedChannelResolver,
  resolveServerOrderIndex?: DiscordServerOrderResolver
): DiscordDirectory {
  const needle = search.trim().toLowerCase()
  const matchesQuery = (conv: LocalConversation) => {
    if (!needle) return true
    const haystack = [
      conv.title,
      conv.guildName,
      conv.categoryName,
      conv.parentName,
      conv.topic,
      ...(conv.participants ?? []).flatMap((p) => [p.displayName, p.handle]),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
    return haystack.includes(needle)
  }

  const dms: LocalConversation[] = []
  const byGuild = new Map<
    string,
    {
      guildId: string
      accountId?: string
      guildName: string
      guildAvatarUrl: string
      guildPosition: number
      channels: LocalConversation[]
      threads: LocalConversation[]
    }
  >()

  for (const row of rows) {
    const guildId = row.guildId
    if (row.kind === "direct" || row.kind === "group" || !guildId) {
      if (matchesQuery(row)) dms.push(row)
      continue
    }
    const guildKey = row.accountId ? `${row.accountId}::${guildId}` : guildId
    let guild = byGuild.get(guildKey)
    if (!guild) {
      guild = {
        guildId,
        ...(row.accountId ? { accountId: row.accountId } : {}),
        guildName: row.guildName || "Discord server",
        guildAvatarUrl: safeRemoteURL(row.guildAvatarUrl),
        guildPosition: row.guildPosition ?? 0,
        channels: [],
        threads: [],
      }
      byGuild.set(guildKey, guild)
    } else {
      if (!guild.guildAvatarUrl && row.guildAvatarUrl)
        guild.guildAvatarUrl = safeRemoteURL(row.guildAvatarUrl)
      if (!guild.guildPosition && row.guildPosition)
        guild.guildPosition = row.guildPosition
    }
    if (row.kind === "thread") guild.threads.push(row)
    else guild.channels.push(row)
  }

  dms.sort(compareActivityDesc)

  const servers: DiscordServerGroup[] = []
  for (const guild of byGuild.values()) {
    const pinnedOrder = resolvePinnedIds
      ? resolvePinnedIds(guild.guildId, guild.accountId)
      : []
    const pinnedIndexById = new Map<string, number>()
    for (let i = 0; i < pinnedOrder.length; i += 1) {
      const id = pinnedOrder[i]
      if (id && !pinnedIndexById.has(id)) pinnedIndexById.set(id, i)
    }

    const threadsByParent = new Map<string, LocalConversation[]>()
    const orphanThreads: LocalConversation[] = []
    const pinnedThreads: LocalConversation[] = []
    const channelIds = new Set(guild.channels.map((c) => c.id))

    for (const thread of guild.threads) {
      const keep = !needle || matchesQuery(thread)
      if (!keep) continue
      if (pinnedIndexById.has(thread.id)) {
        pinnedThreads.push(thread)
        continue
      }
      if (thread.parentId && channelIds.has(thread.parentId)) {
        const list = threadsByParent.get(thread.parentId) ?? []
        list.push(thread)
        threadsByParent.set(thread.parentId, list)
      } else {
        orphanThreads.push(thread)
      }
    }
    for (const list of threadsByParent.values()) list.sort(compareActivityDesc)
    orphanThreads.sort(compareActivityDesc)

    const catMap = new Map<string, DiscordCategoryGroup>()
    const pinnedNodes: DiscordChannelNode[] = []
    const ensureCategory = (
      categoryId: string,
      categoryName: string,
      categoryPosition: number
    ) => {
      const key =
        categoryId ||
        (categoryName
          ? `__named__:${categoryName.toLowerCase()}`
          : "__uncategorized__")
      let cat = catMap.get(key)
      if (!cat) {
        cat = {
          categoryId,
          categoryName,
          categoryPosition,
          channels: [],
        }
        catMap.set(key, cat)
      }
      return cat
    }

    let unreadCount = 0
    let mentionCount = 0
    let channelCount = 0

    for (const channel of guild.channels) {
      const childThreads = threadsByParent.get(channel.id) ?? []
      if (needle && !matchesQuery(channel) && childThreads.length === 0)
        continue
      const node: DiscordChannelNode = { channel, threads: childThreads }
      if (pinnedIndexById.has(channel.id)) {
        pinnedNodes.push(node)
      } else {
        const cat = ensureCategory(
          channel.categoryId ?? "",
          channel.categoryName ?? "",
          channel.categoryId ? (channel.categoryPosition ?? 0) : -1
        )
        cat.channels.push(node)
      }
      channelCount += 1 + childThreads.length
      if (channel.hasUnread) unreadCount += 1
      mentionCount += channel.mentionCount ?? 0
      for (const th of childThreads) {
        if (th.hasUnread) unreadCount += 1
        mentionCount += th.mentionCount ?? 0
      }
    }

    for (const thread of pinnedThreads) {
      pinnedNodes.push({ channel: thread, threads: [] })
      channelCount += 1
      if (thread.hasUnread) unreadCount += 1
      mentionCount += thread.mentionCount ?? 0
    }

    for (const thread of orphanThreads) {
      const cat = ensureCategory(
        thread.categoryId ?? "",
        thread.categoryName || thread.parentName || "Threads",
        thread.categoryId ? (thread.categoryPosition ?? 0) : 9999
      )
      cat.channels.push({ channel: thread, threads: [] })
      channelCount += 1
      if (thread.hasUnread) unreadCount += 1
      mentionCount += thread.mentionCount ?? 0
    }

    if (channelCount === 0) continue

    pinnedNodes.sort(
      (a, b) =>
        (pinnedIndexById.get(a.channel.id) ?? Number.MAX_SAFE_INTEGER) -
        (pinnedIndexById.get(b.channel.id) ?? Number.MAX_SAFE_INTEGER)
    )

    const categories = [...catMap.values()].sort((a, b) => {
      const aTop = !a.categoryId && !a.categoryName
      const bTop = !b.categoryId && !b.categoryName
      if (aTop && !bTop) return -1
      if (!aTop && bTop) return 1
      if (a.categoryPosition !== b.categoryPosition)
        return a.categoryPosition - b.categoryPosition
      return a.categoryName.localeCompare(b.categoryName, undefined, {
        sensitivity: "base",
      })
    })
    for (const cat of categories) {
      cat.channels.sort((a, b) => {
        const posDiff = (a.channel.position ?? 0) - (b.channel.position ?? 0)
        if (posDiff !== 0) return posDiff
        return (a.channel.title || "").localeCompare(
          b.channel.title || "",
          undefined,
          { sensitivity: "base" }
        )
      })
    }

    servers.push({
      guildId: guild.guildId,
      ...(guild.accountId ? { accountId: guild.accountId } : {}),
      guildName: guild.guildName,
      guildAvatarUrl: guild.guildAvatarUrl,
      guildPosition: guild.guildPosition,
      unreadCount,
      mentionCount,
      channelCount,
      pinnedChannels: pinnedNodes,
      categories,
    })
  }

  servers.sort((a, b) => {
    if (resolveServerOrderIndex) {
      const orderA = resolveServerOrderIndex(a.guildId, a.accountId)
      const orderB = resolveServerOrderIndex(b.guildId, b.accountId)
      if (orderA >= 0 && orderB >= 0 && orderA !== orderB) {
        return orderA - orderB
      }
      if (orderA >= 0 && orderB < 0) return -1
      if (orderA < 0 && orderB >= 0) return 1
    }
    if (
      a.guildPosition !== b.guildPosition &&
      (a.guildPosition > 0 || b.guildPosition > 0)
    ) {
      if (a.guildPosition === 0) return 1
      if (b.guildPosition === 0) return -1
      return a.guildPosition - b.guildPosition
    }
    return a.guildName.localeCompare(b.guildName, undefined, {
      sensitivity: "base",
    })
  })

  const totalCount =
    dms.length + servers.reduce((sum, s) => sum + s.channelCount, 0)
  return { directMessages: dms, servers, totalCount }
}

/** Resolves Discord `<@12345>` and `<@!12345>` mentions to readable `@DisplayName`. */
export function formatDiscordMentionsForDisplay(
  text: string,
  mentions?: readonly LocalParticipant[]
): string {
  if (!text || !mentions?.length) return text
  const byId = new Map<string, string>()
  for (const m of mentions) {
    if (m.id) byId.set(m.id, m.displayName || m.handle || m.id)
  }
  if (byId.size === 0) return text
  return text.replace(/<@!?(\d{5,25})>/g, (match, id: string) => {
    const name = byId.get(id)
    return name ? `@${name}` : match
  })
}

/** Converts composer `@mentions` into Discord's `<@userId>` wire syntax. */
export function formatDiscordMentionsForSend(
  text: string,
  mentions?: readonly {
    userId?: string
    label?: string
    id?: string
    username?: string
    displayName?: string
    offset?: number
    length?: number
  }[]
): string {
  if (!text || !mentions?.length) return text
  const resolveId = (m: { userId?: string; id?: string }) => {
    const raw = (m.userId || m.id || "").trim()
    return /^\d{5,25}$/.test(raw) ? raw : ""
  }

  // Replace from right to left when offset/length are available so indices stay valid.
  const isPositioned = (m: {
    userId?: string
    id?: string
    offset?: number
    length?: number
  }) =>
    resolveId(m) !== "" &&
    typeof m.offset === "number" &&
    typeof m.length === "number" &&
    m.offset >= 0 &&
    m.length > 0 &&
    m.offset + m.length <= text.length

  const positioned = mentions
    .filter(isPositioned)
    .sort((a, b) => (b.offset ?? 0) - (a.offset ?? 0))
  const unpositioned = mentions.filter((m) => !isPositioned(m))

  if (positioned.length > 0) {
    let out = text
    let lastStart = Number.POSITIVE_INFINITY
    for (const m of positioned) {
      const start = m.offset!
      const end = start + m.length!
      if (end > lastStart) continue
      lastStart = start
      out = `${out.slice(0, start)}<@${resolveId(m)}>${out.slice(end)}`
    }
    text = out
  }

  if (unpositioned.length === 0) return text

  // Match labeled mentions (e.g. ConnectorMention `{ userId, label }`) to non-overlapping spans.
  const used = new Array<boolean>(text.length).fill(false)
  const spans: { start: number; end: number; uid: string }[] = []
  const candidates = unpositioned
    .map((m) => ({
      uid: resolveId(m),
      token:
        m.label?.trim() ||
        (m.username
          ? `@${m.username}`
          : m.displayName
            ? `@${m.displayName}`
            : ""),
    }))
    .filter((c) => c.uid && c.token)
    .sort((a, b) => b.token.length - a.token.length)

  const isWordChar = (ch: string | undefined) => !!ch && /[A-Za-z0-9_]/.test(ch)

  for (const { uid, token } of candidates) {
    let from = 0
    while (from <= text.length - token.length) {
      const idx = text.indexOf(token, from)
      if (idx < 0) break
      const end = idx + token.length
      const overlaps = used.slice(idx, end).some(Boolean)
      const boundaryOk =
        !isWordChar(text[end]) && (idx === 0 || !isWordChar(text[idx - 1]))
      if (!overlaps && boundaryOk) {
        for (let i = idx; i < end; i++) used[i] = true
        spans.push({ start: idx, end, uid })
        break
      }
      from = idx + 1
    }
  }

  if (spans.length === 0) return text
  spans.sort((a, b) => b.start - a.start)
  let out = text
  for (const span of spans) {
    out = `${out.slice(0, span.start)}<@${span.uid}>${out.slice(span.end)}`
  }
  return out
}

function formatEmbedsText(
  baseText: string,
  embeds?: readonly LocalEmbed[]
): string {
  if (!embeds?.length) return baseText
  const blocks: string[] = []
  for (const embed of embeds) {
    const lines: string[] = []
    if (embed.authorName) lines.push(`**${embed.authorName}**`)
    if (embed.title) {
      lines.push(
        embed.url && /^https?:\/\//i.test(embed.url)
          ? `[${embed.title}](${embed.url})`
          : `**${embed.title}**`
      )
    }
    if (embed.description) lines.push(embed.description)
    if (embed.fields?.length) {
      for (const field of embed.fields) {
        if (field.name && field.value)
          lines.push(`**${field.name}**: ${field.value}`)
        else if (field.name) lines.push(`**${field.name}**`)
        else if (field.value) lines.push(field.value)
      }
    }
    if (embed.footerText) lines.push(`_${embed.footerText}_`)
    const summary = lines.join("\n").trim()
    if (!summary) continue
    // Skip duplicate plain URL previews when the exact link/title is already the body.
    if (
      embed.url &&
      baseText.includes(embed.url) &&
      !embed.description &&
      !embed.authorName &&
      !embed.fields?.length
    )
      continue
    blocks.push(summary)
  }
  if (blocks.length === 0) return baseText
  const combined = blocks.join("\n\n")
  return baseText.trim() ? `${baseText}\n\n${combined}` : combined
}

const LOCAL_IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico)$/i
const LOCAL_VIDEO_EXT = /\.(?:mp4|mov|webm|m4v|ogv|mkv)$/i
const LOCAL_AUDIO_EXT = /\.(?:mp3|wav|ogg|oga|opus|m4a|flac|aac)$/i

export function inferLocalAttachmentType(
  contentType?: string,
  filename?: string
): "image" | "video" | "audio" | "file" {
  const major = (contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
    .split("/")[0]
  if (major === "image" || major === "video" || major === "audio") return major
  const name = (filename ?? "").trim()
  if (LOCAL_IMAGE_EXT.test(name)) return "image"
  if (LOCAL_VIDEO_EXT.test(name)) return "video"
  if (LOCAL_AUDIO_EXT.test(name)) return "audio"
  return "file"
}

// An embed's original media sits on a server its sender can choose, which would
// learn the reader's IP address and when they read the message. Load only the
// copies on Discord's own hosts. Discord proxies outside media through
// images-ext-N.discordapp.net.
function isDiscordMediaHost(hostname: string): boolean {
  return (
    hostname === "cdn.discordapp.com" || hostname.endsWith(".discordapp.net")
  )
}

function discordMediaURL(url?: string): string {
  const parsed = URL.parse(safeRemoteURL(url))
  return parsed && isDiscordMediaHost(parsed.hostname) ? url! : ""
}

function isPlayableEmbedVideoURL(url: string, embedType?: string): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== "https:") return false
    // GIF libraries serve everyone's GIFs, so a sender cannot read their logs.
    if (
      !isDiscordMediaHost(parsed.hostname) &&
      !parsed.hostname.endsWith(".tenor.com") &&
      !parsed.hostname.endsWith(".giphy.com")
    ) {
      return false
    }
    return (
      embedType === "gifv" ||
      /\.(?:mp4|webm|mov|m4v|ogv)$/.test(parsed.pathname.toLowerCase())
    )
  } catch {
    return false
  }
}

export function localConnectorMessage(
  service: LocalService,
  conversationID: string,
  message: LocalMessage,
  accountId?: string
) {
  const prefix = localMessagePrefix(service, conversationID, accountId)
  const rawText = message.content ?? ""
  let displayText =
    service === "discord"
      ? formatEmbedsText(
          formatDiscordMentionsForDisplay(rawText, message.mentions),
          message.embeds
        )
      : rawText

  const attachments: {
    type: "image" | "video" | "audio" | "file"
    name: string
    url: string
    sourceId?: string
    contentType?: string
    size?: number
    proxyUrl?: string
    width?: number
    height?: number
    durationSecs?: number
  }[] = (message.attachments ?? []).map((attachment) => {
    const primaryUrl = safeLocalAttachmentURL(attachment.url, service)
    const fallbackProxy = safeRemoteURL(attachment.proxyUrl)
    return {
      type: inferLocalAttachmentType(
        attachment.contentType,
        attachment.filename
      ),
      name: attachment.filename || "Attachment",
      url: primaryUrl || fallbackProxy,
      ...(attachment.id ? { sourceId: attachment.id } : {}),
      ...(attachment.contentType
        ? { contentType: attachment.contentType }
        : {}),
      ...(typeof attachment.size === "number" && attachment.size >= 0
        ? { size: attachment.size }
        : {}),
      ...(fallbackProxy ? { proxyUrl: fallbackProxy } : {}),
      ...(typeof attachment.width === "number" && attachment.width > 0
        ? { width: attachment.width }
        : {}),
      ...(typeof attachment.height === "number" && attachment.height > 0
        ? { height: attachment.height }
        : {}),
      ...(typeof attachment.durationSecs === "number" &&
      attachment.durationSecs >= 0
        ? { durationSecs: attachment.durationSecs }
        : {}),
    }
  })

  if (service === "discord" && message.stickers?.length) {
    const existingUrls = new Set(attachments.map((a) => a.url).filter(Boolean))
    const lottieNames: string[] = []
    for (const sticker of message.stickers) {
      const stickerUrl = safeRemoteURL(sticker.url)
      if (
        stickerUrl &&
        sticker.formatType !== 3 &&
        !existingUrls.has(stickerUrl)
      ) {
        existingUrls.add(stickerUrl)
        attachments.push({
          type: "image",
          name: sticker.name || "Sticker",
          url: stickerUrl,
          ...(sticker.id ? { sourceId: sticker.id } : {}),
        })
      } else if ((sticker.formatType === 3 || !stickerUrl) && sticker.name) {
        lottieNames.push(`[Sticker: ${sticker.name}]`)
      }
    }
    if (lottieNames.length > 0) {
      const fallback = lottieNames.join(" ")
      displayText = displayText.trim()
        ? `${displayText.trimEnd()}\n\n${fallback}`
        : fallback
    }
  }

  if (service === "discord" && message.embeds?.length) {
    const existingUrls = new Set(attachments.map((a) => a.url).filter(Boolean))
    for (const embed of message.embeds) {
      const videoCandidate =
        safeRemoteURL(embed.videoProxyUrl) || safeRemoteURL(embed.videoUrl)
      if (
        videoCandidate &&
        isPlayableEmbedVideoURL(videoCandidate, embed.type) &&
        !existingUrls.has(videoCandidate)
      ) {
        existingUrls.add(videoCandidate)
        attachments.push({
          type: "video",
          name: embed.title || "Embedded video",
          url: videoCandidate,
        })
        continue
      }
      const image =
        discordMediaURL(embed.imageUrl) ||
        discordMediaURL(embed.imageProxyUrl) ||
        discordMediaURL(embed.thumbnailUrl) ||
        discordMediaURL(embed.thumbnailProxyUrl)
      if (image && !existingUrls.has(image)) {
        existingUrls.add(image)
        attachments.push({
          type: "image",
          name: embed.title || "Embedded image",
          url: image,
        })
      }
    }
  }

  return {
    id: prefix + message.id,
    messageId: prefix + message.id,
    clientActionId: message.nonce ?? "",
    senderId: message.author?.id ?? "",
    senderName:
      message.author?.displayName ||
      (message.author?.isSelf ? "You" : "Unknown"),
    senderAvatarUrl: safeRemoteURL(message.author?.avatarUrl),
    text: displayText,
    sentAt:
      !message.timestamp && service === "googlemessages"
        ? ""
        : timestamp(message.timestamp),
    editedAt: message.editedAt ? timestamp(message.editedAt) : "",
    replyToMessageId: message.replyToId ? prefix + message.replyToId : "",
    reactions: (message.reactions ?? [])
      .filter((r) => r.count > 0)
      .map((r) => ({
        emoji: r.emoji ?? "",
        customEmojiId: r.customEmojiId ?? "",
        count: r.count,
        byMe: r.byMe === true,
      })),
    isFromSelf: message.author?.isSelf === true,
    attachments,
  }
}

export const MAX_DISCORD_ATTACHMENTS = 10
export const MAX_DISCORD_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_DISCORD_TOTAL_BYTES = 100 * 1024 * 1024
export const MAX_GOOGLE_MESSAGES_ATTACHMENTS = 5
export const MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const MAX_GOOGLE_MESSAGES_TOTAL_BYTES = 25 * 1024 * 1024

/** Captures the destination before awaiting IPC; a later chat switch cannot retarget a send. */
const GOOGLE_MESSAGES_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
}

function inferGoogleMessagesAttachmentMime(name: string): string {
  const dot = name.lastIndexOf(".")
  if (dot < 0) return ""
  return GOOGLE_MESSAGES_MIME_BY_EXT[name.slice(dot).toLowerCase()] || ""
}

export async function sendLocalMessage(
  bridge: {
    channelSend: (
      service: LocalService,
      id: string,
      text: string,
      handle?: string,
      actionId?: string,
      accountId?: string,
      options?: {
        guildId?: string
        replyToId?: string
        attachments?: {
          name: string
          bytes: Uint8Array
          contentType?: string
        }[]
      }
    ) => Promise<unknown>
  },
  selection: LocalSelection,
  text: string,
  options?: {
    files?: readonly File[]
    replyToMessageId?: string
    mentions?: readonly {
      userId?: string
      label?: string
      id?: string
      username?: string
      displayName?: string
      offset?: number
      length?: number
    }[]
    retryActionId?: string
    localAccountId?: string
    status?: LocalStatus
  }
) {
  if (!canSendLocally(selection, options?.status))
    throw new Error(
      selection.service === "googlemessages"
        ? "This conversation is read-only on this computer."
        : "This conversation is read-only on this Mac."
    )
  const { service, conversation } = selection
  const files = options?.files ?? []
  if (service === "googlemessages") {
    const webPairing =
      conversation?.pairingMethod === "web" ||
      options?.status?.pairingMethod === "web"
    if (
      webPairing &&
      (files.length || options?.replyToMessageId || options?.mentions?.length)
    ) {
      throw new Error("This Google Messages session supports text only.")
    }
    if (options?.replyToMessageId || options?.mentions?.length)
      throw new Error(
        "Google Messages currently supports text and attachments. Remove replies or mentions before sending."
      )
    const content = text.trim()
    if (!content && files.length === 0)
      throw new Error(
        webPairing ? "Enter a message." : "Enter a message or attach a file."
      )
    if (content.length > 8000)
      throw new Error("Enter a message under 8,000 characters.")
    if (files.length > MAX_GOOGLE_MESSAGES_ATTACHMENTS)
      throw new Error(
        `Google Messages supports at most ${MAX_GOOGLE_MESSAGES_ATTACHMENTS} attachments.`
      )
    let attachments:
      | { name: string; bytes: Uint8Array; contentType?: string }[]
      | undefined
    if (files.length > 0) {
      let total = 0
      attachments = []
      for (const file of files) {
        const filename = file.name || "attachment"
        if (file.size === 0)
          throw new Error(`"${filename}" is empty and cannot be sent.`)
        if (file.size > MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES)
          throw new Error(`"${filename}" exceeds the 10 MB upload limit.`)
        total += file.size
        if (total > MAX_GOOGLE_MESSAGES_TOTAL_BYTES)
          throw new Error("Attachments exceed the 25 MB total upload limit.")
        const buffer = await file.arrayBuffer()
        if (buffer.byteLength === 0)
          throw new Error(`"${filename}" is empty and cannot be sent.`)
        const contentType =
          file.type || inferGoogleMessagesAttachmentMime(filename)
        attachments.push({
          name: filename,
          bytes: new Uint8Array(buffer),
          ...(contentType ? { contentType } : {}),
        })
      }
    }
    return bridge.channelSend(
      service,
      conversation!.id,
      content,
      conversation!.handle,
      options?.retryActionId || crypto.randomUUID(),
      conversation!.accountId || options?.localAccountId,
      attachments?.length ? { attachments } : undefined
    )
  }
  if (service !== "discord") {
    if (files.length || options?.replyToMessageId || options?.mentions?.length)
      throw new Error(
        "Local chats currently send text only. Remove attachments, replies, and mentions before sending."
      )
    const content = text.trim()
    if (!content || content.length > 8000)
      throw new Error("Enter a message under 8,000 characters.")
    return bridge.channelSend(
      service,
      conversation!.id,
      content,
      conversation!.handle,
      options?.retryActionId || crypto.randomUUID(),
      options?.localAccountId
    )
  }

  if (
    options?.localAccountId &&
    conversation!.accountId &&
    options.localAccountId !== conversation!.accountId
  ) {
    throw new Error(
      "Selected Discord account does not match this conversation. Switch conversations and try again."
    )
  }

  const content = formatDiscordMentionsForSend(text, options?.mentions).trim()
  if (!content && files.length === 0)
    throw new Error("Enter a message or attach a file.")
  if (content.length > 4000)
    throw new Error("Discord messages must be under 4,000 characters.")
  if (files.length > MAX_DISCORD_ATTACHMENTS)
    throw new Error(
      `Discord messages support at most ${MAX_DISCORD_ATTACHMENTS} attachments.`
    )

  let attachments:
    | { name: string; bytes: Uint8Array; contentType?: string }[]
    | undefined
  if (files.length > 0) {
    let total = 0
    attachments = []
    for (const file of files) {
      if (file.size > MAX_DISCORD_ATTACHMENT_BYTES)
        throw new Error(`"${file.name}" exceeds the 25 MB upload limit.`)
      total += file.size
      if (total > MAX_DISCORD_TOTAL_BYTES)
        throw new Error("Attachments exceed the 100 MB total upload limit.")
      const buffer = await file.arrayBuffer()
      attachments.push({
        name: file.name || "attachment",
        bytes: new Uint8Array(buffer),
        ...(file.type ? { contentType: file.type } : {}),
      })
    }
  }

  const replyToId = options?.replyToMessageId
    ? extractLocalMessageId(
        service,
        conversation!.id,
        options.replyToMessageId,
        conversation!.accountId
      )
    : undefined

  const extraOptions: {
    guildId?: string
    replyToId?: string
    attachments?: { name: string; bytes: Uint8Array; contentType?: string }[]
  } = {
    ...(conversation!.guildId ? { guildId: conversation!.guildId } : {}),
    ...(replyToId ? { replyToId } : {}),
    ...(attachments?.length ? { attachments } : {}),
  }

  return bridge.channelSend(
    service,
    conversation!.id,
    content,
    conversation!.handle,
    options?.retryActionId || crypto.randomUUID(),
    conversation!.accountId || options?.localAccountId,
    Object.keys(extraOptions).length > 0 ? extraOptions : undefined
  )
}
