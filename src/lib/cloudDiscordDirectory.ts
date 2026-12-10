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
  pinnedChannels: CloudDiscordChannelNode[]
  categories: CloudDiscordCategoryGroup[]
  channelCount: number
  unreadCount: number
}

export type CloudDiscordAccountSummary = {
  accountId: string
  label: string
  handle?: string
}

export type CloudDiscordDirectoryModel = {
  directMessages: CloudDiscordEntry[]
  servers: CloudDiscordServerGroup[]
  botSessions: Session[]
  accounts: CloudDiscordAccountSummary[]
  totalCount: number
}

export type OrganizeCloudDiscordOptions = {
  resolvePinnedIds?: (guildId: string, accountId?: string) => readonly string[]
  resolveServerOrderIndex?: (guildId: string, accountId?: string) => number
  isSessionUnread?: (session: Session) => boolean
  knownAccounts?: readonly {
    accountId: string
    displayName?: string
    handle?: string
  }[]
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

function formatKnownAccountLabel(account: {
  accountId: string
  displayName?: string
  handle?: string
}): string {
  const displayName = account.displayName?.trim() || ""
  const handle = account.handle?.trim().replace(/^@/, "") || ""
  if (
    displayName &&
    handle &&
    displayName.toLowerCase() !== handle.toLowerCase()
  ) {
    return `${displayName} (@${handle})`
  }
  if (displayName) return displayName
  if (handle) return `@${handle}`
  return account.accountId
}

/**
 * Organizes cloud-synced Discord sessions into the exact same hierarchy Ditto
 * Desktop renders: Direct Messages (sorted by recent activity) + collapsible
 * Servers (custom server order, pinned channels, categories, channels, and
 * nested threads) + Ditto Bot sessions.
 */
export function organizeCloudDiscordSessions(
  sessions: readonly Session[],
  search = "",
  accountFilter = "all",
  options?: OrganizeCloudDiscordOptions
): CloudDiscordDirectoryModel {
  const q = search.trim().toLowerCase()
  const accountMap = new Map<string, { label: string; handle?: string }>()

  for (const known of options?.knownAccounts ?? []) {
    const id = known.accountId?.trim()
    if (!id) continue
    const handle = known.handle?.trim().replace(/^@/, "") || undefined
    accountMap.set(id, {
      label: formatKnownAccountLabel({
        accountId: id,
        displayName: known.displayName,
        handle,
      }),
      ...(handle ? { handle } : {}),
    })
  }

  const desktopEntries: CloudDiscordEntry[] = []
  const botSessions: Session[] = []

  const matchesQuery = (entry: CloudDiscordEntry): boolean => {
    if (!q) return true
    const haystack = [
      entry.display.title,
      entry.display.guildName,
      entry.display.parentName,
      entry.display.topic,
      entry.display.accountLabel,
      entry.categoryName,
      typeof entry.session.metadata?.contactHandle === "string"
        ? entry.session.metadata.contactHandle
        : "",
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  }

  for (const session of sessions) {
    const display = parseDiscordSessionDisplay(session)
    if (!display.isDesktopSynced) {
      if (
        !q ||
        `${session.title || ""} ${display.guildName} ${typeof session.metadata?.chat === "string" ? session.metadata.chat : ""}`
          .toLowerCase()
          .includes(q)
      ) {
        botSessions.push(session)
      }
      continue
    }
    if (display.accountId) {
      const existing = accountMap.get(display.accountId)
      const labelHandleMatch = display.accountLabel.match(/\(@([^)]+)\)/)
      const extractedHandle = labelHandleMatch?.[1]?.trim() || ""
      if (
        display.accountLabel &&
        (!existing || existing.label === display.accountId)
      ) {
        accountMap.set(display.accountId, {
          label: display.accountLabel,
          ...(existing?.handle ? { handle: existing.handle } : {}),
        })
      } else if (existing && !existing.handle && extractedHandle) {
        accountMap.set(display.accountId, {
          label: existing.label,
          handle: extractedHandle,
        })
      } else if (!existing) {
        accountMap.set(display.accountId, { label: display.accountId })
      }
    }
    if (
      accountFilter !== "all" &&
      accountFilter !== "__bot__" &&
      display.accountId !== accountFilter
    ) {
      continue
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
      guildPosition: parseIntMeta(meta?.guildPosition, 0),
      position: parseIntMeta(meta?.position, 0),
      activityMs: activityMillis(session),
    })
  }

  const accounts: CloudDiscordAccountSummary[] = [...accountMap.entries()].map(
    ([accountId, info]) => ({
      accountId,
      label: info.label,
      ...(info.handle ? { handle: info.handle } : {}),
    })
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
    const effectiveGuildName =
      entry.display.guildName ||
      (!entry.display.isDirect && entry.display.guildId ? "Discord server" : "")
    if (entry.display.isDirect || !effectiveGuildName) {
      if (matchesQuery(entry)) dms.push(entry)
      continue
    }
    const guildId =
      entry.display.guildId || `name:${effectiveGuildName.toLowerCase()}`
    const key = entry.display.accountId
      ? `${entry.display.accountId}::${guildId}`
      : guildId
    let bucket = guildBuckets.get(key)
    if (!bucket) {
      bucket = {
        guildKey: key,
        guildId,
        guildName: effectiveGuildName,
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

  const isUnread = options?.isSessionUnread
  const resolvePinnedIds = options?.resolvePinnedIds
  const resolveServerOrderIndex = options?.resolveServerOrderIndex

  const servers: CloudDiscordServerGroup[] = []
  for (const bucket of guildBuckets.values()) {
    const pinnedOrder = resolvePinnedIds
      ? resolvePinnedIds(bucket.guildId, bucket.accountId || undefined)
      : []
    const pinnedIndexById = new Map<string, number>()
    for (let i = 0; i < pinnedOrder.length; i += 1) {
      const id = pinnedOrder[i]
      if (id && !pinnedIndexById.has(id)) pinnedIndexById.set(id, i)
    }

    const pinIdFor = (entry: CloudDiscordEntry): string =>
      entry.display.channelId || entry.session.id

    const channelById = new Map<string, CloudDiscordEntry>()
    const regularChannels: CloudDiscordEntry[] = []
    const threadsByParent = new Map<string, CloudDiscordEntry[]>()
    const orphanThreads: CloudDiscordEntry[] = []
    const pinnedThreads: CloudDiscordEntry[] = []

    for (const row of bucket.rows) {
      if (row.display.threadKind !== "thread" && row.display.channelId) {
        channelById.set(row.display.channelId, row)
      }
    }

    for (const row of bucket.rows) {
      if (row.display.threadKind === "thread") {
        if (!matchesQuery(row)) continue
        if (pinnedIndexById.has(pinIdFor(row))) {
          pinnedThreads.push(row)
          continue
        }
        if (row.display.parentId && channelById.has(row.display.parentId)) {
          const list = threadsByParent.get(row.display.parentId) ?? []
          list.push(row)
          threadsByParent.set(row.display.parentId, list)
        } else {
          orphanThreads.push(row)
        }
      } else {
        regularChannels.push(row)
      }
    }

    const categoryMap = new Map<string, CloudDiscordCategoryGroup>()
    const pinnedNodes: CloudDiscordChannelNode[] = []
    let unreadCount = 0
    let channelCount = 0

    const countUnread = (entry: CloudDiscordEntry) => {
      if (isUnread?.(entry.session)) {
        unreadCount += 1
      }
    }

    const attachToCategory = (
      row: CloudDiscordEntry,
      threads: CloudDiscordEntry[],
      fallbackCategoryName = ""
    ) => {
      const catName = row.categoryName || fallbackCategoryName
      const catKey =
        row.categoryId ||
        (catName ? `name:${catName.toLowerCase()}` : "__uncategorized__")
      let cat = categoryMap.get(catKey)
      if (!cat) {
        cat = {
          categoryId: row.categoryId,
          categoryName: catName,
          categoryPosition: row.categoryId
            ? row.categoryPosition
            : catName
              ? fallbackCategoryName && !row.categoryName
                ? 9999
                : row.categoryPosition
              : -1,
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
      if (q && !matchesQuery(ch) && nested.length === 0) continue
      nested.sort(
        (a, b) =>
          b.activityMs - a.activityMs ||
          a.display.title.localeCompare(b.display.title, undefined, {
            sensitivity: "base",
          })
      )
      const node: CloudDiscordChannelNode = { channel: ch, threads: nested }
      if (pinnedIndexById.has(pinIdFor(ch))) {
        pinnedNodes.push(node)
      } else {
        attachToCategory(ch, nested)
      }
      channelCount += 1 + nested.length
      countUnread(ch)
      for (const th of nested) countUnread(th)
    }

    for (const thread of pinnedThreads) {
      pinnedNodes.push({ channel: thread, threads: [] })
      channelCount += 1
      countUnread(thread)
    }

    for (const orphan of orphanThreads) {
      attachToCategory(orphan, [], orphan.display.parentName || "Threads")
      channelCount += 1
      countUnread(orphan)
    }

    if (channelCount === 0) continue

    pinnedNodes.sort(
      (a, b) =>
        (pinnedIndexById.get(pinIdFor(a.channel)) ?? Number.MAX_SAFE_INTEGER) -
        (pinnedIndexById.get(pinIdFor(b.channel)) ?? Number.MAX_SAFE_INTEGER)
    )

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
      pinnedChannels: pinnedNodes,
      categories,
      channelCount,
      unreadCount,
    })
  }

  servers.sort((a, b) => {
    if (resolveServerOrderIndex) {
      const orderA = resolveServerOrderIndex(
        a.guildId,
        a.accountId || undefined
      )
      const orderB = resolveServerOrderIndex(
        b.guildId,
        b.accountId || undefined
      )
      if (orderA >= 0 && orderB >= 0 && orderA !== orderB) {
        return orderA - orderB
      }
      if (orderA >= 0 && orderB < 0) return -1
      if (orderA < 0 && orderB >= 0) return 1
    }
    if (a.guildPosition !== b.guildPosition) {
      return a.guildPosition - b.guildPosition
    }
    return a.guildName.localeCompare(b.guildName, undefined, {
      sensitivity: "base",
    })
  })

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
