import type { Session } from "@/api/sessions"
import {
  type DiscordSessionDisplay,
  parseDiscordSessionDisplay,
} from "./discordMedia"

export type CloudDiscordEntry = {
  session: Session
  display: DiscordSessionDisplay
  categoryId: string
  categoryName: string
  categoryPosition: number
  guildPosition: number
  position: number
  activityMs: number
}

export type CloudDiscordChannelNode = {
  channel: CloudDiscordEntry
  threads: CloudDiscordEntry[]
}

export type CloudDiscordCategoryGroup = {
  categoryId: string
  categoryName: string
  categoryPosition: number
  channels: CloudDiscordChannelNode[]
}

export type CloudDiscordServerGroup = {
  guildKey: string
  guildId: string
  guildName: string
  guildAvatarUrl: string
  guildPosition: number
  accountId: string
  accountLabel: string
  categories: CloudDiscordCategoryGroup[]
  channelCount: number
}

export type CloudDiscordAccountSummary = {
  accountId: string
  label: string
}

export type CloudDiscordDirectoryModel = {
  directMessages: CloudDiscordEntry[]
  servers: CloudDiscordServerGroup[]
  botSessions: Session[]
  accounts: CloudDiscordAccountSummary[]
  totalCount: number
}

const parseIntMeta = (value: unknown, fallback = 0): number => {
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value)
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

const activityMillis = (session: Session): number => {
  const raw = session.lastActivityAt || session.updatedAt || ""
  const ms = raw ? Date.parse(raw) : Number.NaN
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

/**
 * Organizes cloud-synced Discord sessions into the same hierarchy Ditto Desktop
 * renders: Direct Messages (sorted by recent activity) + collapsible Servers
 * (with categories, channels, and nested threads) + Ditto Bot sessions.
 */
export function organizeCloudDiscordSessions(
  sessions: readonly Session[],
  search = "",
  accountFilter = "all"
): CloudDiscordDirectoryModel {
  const q = search.trim().toLowerCase()
  const accountMap = new Map<string, string>()

  const desktopEntries: CloudDiscordEntry[] = []
  const botSessions: Session[] = []

  for (const session of sessions) {
    const display = parseDiscordSessionDisplay(session)
    if (!display.isDesktopSynced) {
      if (
        !q ||
        `${session.title || ""} ${display.guildName}`.toLowerCase().includes(q)
      ) {
        botSessions.push(session)
      }
      continue
    }
    if (display.accountId) {
      const existing = accountMap.get(display.accountId)
      if (!existing && display.accountLabel) {
        accountMap.set(display.accountId, display.accountLabel)
      } else if (!accountMap.has(display.accountId)) {
        accountMap.set(display.accountId, display.accountId)
      }
    }
    if (
      accountFilter !== "all" &&
      accountFilter !== "__bot__" &&
      display.accountId !== accountFilter
    ) {
      continue
    }
    if (q) {
      const haystack = [
        display.title,
        display.guildName,
        display.parentName,
        display.topic,
        display.accountLabel,
        typeof session.metadata?.categoryName === "string"
          ? session.metadata.categoryName
          : "",
        typeof session.metadata?.contactHandle === "string"
          ? session.metadata.contactHandle
          : "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(q)) continue
    }
    const meta = session.metadata
    desktopEntries.push({
      session,
      display,
      categoryId:
        typeof meta?.categoryId === "string" ? meta.categoryId.trim() : "",
      categoryName:
        typeof meta?.categoryName === "string" ? meta.categoryName.trim() : "",
      categoryPosition: parseIntMeta(meta?.categoryPosition, 0),
      guildPosition: parseIntMeta(meta?.guildPosition, Number.MAX_SAFE_INTEGER),
      position: parseIntMeta(meta?.position, Number.MAX_SAFE_INTEGER),
      activityMs: activityMillis(session),
    })
  }

  const accounts: CloudDiscordAccountSummary[] = [...accountMap.entries()].map(
    ([accountId, label]) => ({ accountId, label })
  )

  if (accountFilter === "__bot__") {
    return {
      directMessages: [],
      servers: [],
      botSessions,
      accounts,
      totalCount: botSessions.length,
    }
  }

  const dms: CloudDiscordEntry[] = []
  const guildBuckets = new Map<
    string,
    {
      guildKey: string
      guildId: string
      guildName: string
      guildAvatarUrl: string
      guildPosition: number
      accountId: string
      accountLabel: string
      rows: CloudDiscordEntry[]
    }
  >()

  for (const entry of desktopEntries) {
    if (entry.display.isDirect || !entry.display.guildName) {
      dms.push(entry)
      continue
    }
    const guildId =
      entry.display.guildId || `name:${entry.display.guildName.toLowerCase()}`
    const key = entry.display.accountId
      ? `${entry.display.accountId}::${guildId}`
      : guildId
    let bucket = guildBuckets.get(key)
    if (!bucket) {
      bucket = {
        guildKey: key,
        guildId,
        guildName: entry.display.guildName,
        guildAvatarUrl: entry.display.guildAvatarUrl,
        guildPosition: entry.guildPosition,
        accountId: entry.display.accountId,
        accountLabel: entry.display.accountLabel,
        rows: [],
      }
      guildBuckets.set(key, bucket)
    } else {
      if (!bucket.guildAvatarUrl && entry.display.guildAvatarUrl) {
        bucket.guildAvatarUrl = entry.display.guildAvatarUrl
      }
      if (entry.guildPosition < bucket.guildPosition) {
        bucket.guildPosition = entry.guildPosition
      }
    }
    bucket.rows.push(entry)
  }

  dms.sort(
    (a, b) =>
      b.activityMs - a.activityMs ||
      a.display.title.localeCompare(b.display.title, undefined, {
        sensitivity: "base",
      })
  )

  const servers: CloudDiscordServerGroup[] = []
  for (const bucket of guildBuckets.values()) {
    const channelById = new Map<string, CloudDiscordEntry>()
    const regularChannels: CloudDiscordEntry[] = []
    const threadsByParent = new Map<string, CloudDiscordEntry[]>()
    const orphanThreads: CloudDiscordEntry[] = []

    for (const row of bucket.rows) {
      if (row.display.threadKind === "thread" && row.display.parentId) {
        const list = threadsByParent.get(row.display.parentId) ?? []
        list.push(row)
        threadsByParent.set(row.display.parentId, list)
      } else {
        if (row.display.channelId) {
          channelById.set(row.display.channelId, row)
        }
        regularChannels.push(row)
      }
    }

    for (const [parentId, threads] of threadsByParent.entries()) {
      if (!channelById.has(parentId)) {
        orphanThreads.push(...threads)
        threadsByParent.delete(parentId)
      }
    }

    const categoryMap = new Map<string, CloudDiscordCategoryGroup>()
    const attach = (row: CloudDiscordEntry, threads: CloudDiscordEntry[]) => {
      const catKey =
        row.categoryId ||
        (row.categoryName ? `name:${row.categoryName}` : "__uncategorized__")
      let cat = categoryMap.get(catKey)
      if (!cat) {
        cat = {
          categoryId: row.categoryId,
          categoryName: row.categoryName,
          categoryPosition: row.categoryName ? row.categoryPosition : -1,
          channels: [],
        }
        categoryMap.set(catKey, cat)
      }
      threads.sort(
        (a, b) =>
          b.activityMs - a.activityMs ||
          a.display.title.localeCompare(b.display.title, undefined, {
            sensitivity: "base",
          })
      )
      cat.channels.push({ channel: row, threads })
    }

    for (const ch of regularChannels) {
      const nested = ch.display.channelId
        ? (threadsByParent.get(ch.display.channelId) ?? [])
        : []
      attach(ch, nested)
    }
    for (const orphan of orphanThreads) {
      attach(orphan, [])
    }

    const categories = [...categoryMap.values()]
    for (const cat of categories) {
      cat.channels.sort(
        (a, b) =>
          a.channel.position - b.channel.position ||
          b.channel.activityMs - a.channel.activityMs ||
          a.channel.display.title.localeCompare(
            b.channel.display.title,
            undefined,
            {
              sensitivity: "base",
            }
          )
      )
    }
    categories.sort((a, b) => {
      if (!a.categoryName && b.categoryName) return -1
      if (a.categoryName && !b.categoryName) return 1
      return (
        a.categoryPosition - b.categoryPosition ||
        a.categoryName.localeCompare(b.categoryName, undefined, {
          sensitivity: "base",
        })
      )
    })

    servers.push({
      guildKey: bucket.guildKey,
      guildId: bucket.guildId,
      guildName: bucket.guildName,
      guildAvatarUrl: bucket.guildAvatarUrl,
      guildPosition: bucket.guildPosition,
      accountId: bucket.accountId,
      accountLabel: bucket.accountLabel,
      categories,
      channelCount: bucket.rows.length,
    })
  }

  servers.sort(
    (a, b) =>
      a.guildPosition - b.guildPosition ||
      a.guildName.localeCompare(b.guildName, undefined, {
        sensitivity: "base",
      })
  )

  const totalCount =
    dms.length +
    servers.reduce((sum, s) => sum + s.channelCount, 0) +
    (accountFilter === "all" ? botSessions.length : 0)

  return {
    directMessages: dms,
    servers,
    botSessions: accountFilter === "all" ? botSessions : [],
    accounts,
    totalCount,
  }
}
