import { isSearchCardSession, type Session } from "@/api/sessions"
import type { V2ChatsSort } from "./v2ChatsSidebarPrefs"

export interface StudioChatOrderOptions {
  sort: V2ChatsSort
  activityAt?: (id: string) => string | undefined
  isUnread: (session: Session) => boolean
  manualOrder?: readonly string[]
}

export type StudioChatRecencyGroupId =
  | "today"
  | "yesterday"
  | "previous-7-days"
  | "older"

export interface StudioChatRecencyGroup {
  id: StudioChatRecencyGroupId
  sessions: Session[]
}

const active = (session: Session): boolean =>
  !["archived", "deleted"].includes(session.status)

function timestamp(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** Resolve conversation activity before bookkeeping timestamps. */
export function studioChatActivityTime(
  session: Session,
  activityAt?: (id: string) => string | undefined
): number | undefined {
  return (
    timestamp(activityAt?.(session.id)) ??
    timestamp(session.lastActivityAt) ??
    timestamp(session.updatedAt) ??
    timestamp(session.createdAt)
  )
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Sort the ungrouped chat rows without imposing pin placement. Callers split
 * pinned rows before sorting; this helper only handles activity, unread, or a
 * saved manual order. The input is never mutated.
 */
export function sortStudioChats(
  sessions: readonly Session[],
  options: StudioChatOrderOptions
): Session[] {
  const canonicalById = new Map<string, Session>()
  for (const session of sessions) {
    if (!canonicalById.has(session.id)) canonicalById.set(session.id, session)
  }

  const rows = [...canonicalById.values()]
    .map((session, index) => ({
      session,
      index,
    }))
    .filter(({ session }) => active(session) && !isSearchCardSession(session))
    .map(({ session, index }) => ({
      session,
      index,
      activity: studioChatActivityTime(session, options.activityAt) ?? 0,
      unread: options.isUnread(session),
    }))

  if (options.sort === "manual") {
    const manualIndex = new Map<string, number>()
    options.manualOrder?.forEach((id, index) => {
      if (!manualIndex.has(id)) manualIndex.set(id, index)
    })
    return rows
      .sort((a, b) => {
        const aRank = manualIndex.get(a.session.id)
        const bRank = manualIndex.get(b.session.id)
        if (aRank !== undefined || bRank !== undefined) {
          if (aRank === undefined) return 1
          if (bRank === undefined) return -1
          if (aRank !== bRank) return aRank - bRank
        }
        return a.index - b.index
      })
      .map(({ session }) => session)
  }

  return rows
    .sort((a, b) => {
      if (options.sort === "priority" && a.unread !== b.unread) {
        return a.unread ? -1 : 1
      }
      return b.activity - a.activity || compareIds(a.session.id, b.session.id)
    })
    .map(({ session }) => session)
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/**
 * Group an already sorted, unpinned session list by local calendar day. Empty
 * groups are retained so callers can localize/render a stable section order.
 */
export function groupStudioChatsByRecency(
  sessions: readonly Session[],
  options: {
    now?: Date
    activityAt?: (id: string) => string | undefined
  } = {}
): StudioChatRecencyGroup[] {
  const now = options.now ?? new Date()
  const todayStart = startOfLocalDay(now)
  const yesterdayStart = new Date(todayStart)
  yesterdayStart.setDate(yesterdayStart.getDate() - 1)
  const previous7Start = new Date(todayStart)
  previous7Start.setDate(previous7Start.getDate() - 7)

  const grouped: Record<StudioChatRecencyGroupId, Session[]> = {
    today: [],
    yesterday: [],
    "previous-7-days": [],
    older: [],
  }

  for (const session of sessions) {
    const activity = studioChatActivityTime(session, options.activityAt)
    if (activity === undefined || activity < previous7Start.getTime()) {
      grouped.older.push(session)
    } else if (activity >= todayStart.getTime()) {
      grouped.today.push(session)
    } else if (activity >= yesterdayStart.getTime()) {
      grouped.yesterday.push(session)
    } else {
      grouped["previous-7-days"].push(session)
    }
  }

  return [
    { id: "today", sessions: grouped.today },
    { id: "yesterday", sessions: grouped.yesterday },
    { id: "previous-7-days", sessions: grouped["previous-7-days"] },
    { id: "older", sessions: grouped.older },
  ]
}
