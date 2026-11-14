import { createSignal } from "solid-js"
import type { OwedReply } from "@/api/owedReplies"

/**
 * Per-device "done" and "snoozed" marks for owed replies.
 *
 * Why client-side and not a table: an owed reply closes itself on the server
 * the moment the user answers in the chat (the next scan no longer finds it),
 * so the marks here only cover "I handled it elsewhere" and "not now". Those
 * are low-stakes, reversible preferences keyed by a stable message id; losing
 * them on another device costs one extra tap, never data. Keeping them out of
 * Postgres avoids a migration and any cross-user surface for a prototype.
 * Every storage access is guarded: a private window simply forgets.
 */
export type OwedReplyMark =
  | { state: "done"; at: number }
  | { state: "snoozed"; until: number }

type Marks = Record<string, OwedReplyMark>

const KEY_PREFIX = "ditto.owedReplies.v1:"
/** Marks older than this are pruned; the scan window is three weeks. */
const MARK_TTL_MS = 30 * 24 * 60 * 60 * 1000

const read = (uid: string): Marks => {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + uid)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Marks) : {}
  } catch {
    return {}
  }
}

const write = (uid: string, marks: Marks): void => {
  try {
    localStorage.setItem(KEY_PREFIX + uid, JSON.stringify(marks))
  } catch {
    // Storage unavailable: the mark lives for this session only.
  }
}

const prune = (marks: Marks, now: number): Marks => {
  const out: Marks = {}
  for (const [id, mark] of Object.entries(marks)) {
    const stamp = mark.state === "done" ? mark.at : mark.until
    if (now - stamp < MARK_TTL_MS) out[id] = mark
  }
  return out
}

/** A reactive view of one account's marks. */
export function createOwedReplyMarks(uid: () => string | undefined) {
  const [version, setVersion] = createSignal(0)
  const marks = (): Marks => {
    version()
    const id = uid()
    return id ? read(id) : {}
  }
  const update = (fn: (current: Marks) => Marks): void => {
    const id = uid()
    if (!id) return
    write(id, prune(fn(read(id)), Date.now()))
    setVersion((v) => v + 1)
  }
  return {
    marks,
    isHidden: (item: Pick<OwedReply, "id">, now = Date.now()): boolean => {
      const mark = marks()[item.id]
      if (!mark) return false
      return mark.state === "done" || mark.until > now
    },
    markDone: (id: string) =>
      update((m) => ({ ...m, [id]: { state: "done", at: Date.now() } })),
    snooze: (id: string, until: number) =>
      update((m) => ({ ...m, [id]: { state: "snoozed", until } })),
    restore: (id: string) =>
      update((m) => {
        const next = { ...m }
        delete next[id]
        return next
      }),
  }
}

/** Tomorrow at 9:00 local time. */
export const tomorrowMorning = (now = new Date()): number => {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.getTime()
}

/** Next Monday at 9:00 local time (a week from Monday when today is Monday). */
export const nextWeek = (now = new Date()): number => {
  const d = new Date(now)
  const days = ((8 - d.getDay()) % 7 || 7) as number
  d.setDate(d.getDate() + days)
  d.setHours(9, 0, 0, 0)
  return d.getTime()
}

export type OwedAge =
  | { unit: "now" }
  | { unit: "hours"; count: number }
  | { unit: "days"; count: number }
  | { unit: "weeks"; count: number }

/** How long someone has been waiting, in the coarsest honest unit. */
export const owedAge = (sentAt: string, now = Date.now()): OwedAge => {
  const at = new Date(sentAt).getTime()
  if (Number.isNaN(at)) return { unit: "now" }
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000))
  if (hours < 1) return { unit: "now" }
  if (hours < 24) return { unit: "hours", count: hours }
  const days = Math.floor(hours / 24)
  if (days < 14) return { unit: "days", count: days }
  return { unit: "weeks", count: Math.floor(days / 7) }
}

/** Oldest first within the same importance; most important first overall. */
export const orderOwedReplies = (items: readonly OwedReply[]): OwedReply[] =>
  [...items].sort((a, b) =>
    a.importance !== b.importance
      ? b.importance - a.importance
      : new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime()
  )

/** Distinct people, in list order, for the faces stack and the headline. */
export const owedPeople = (
  items: readonly OwedReply[]
): OwedReply["person"][] => {
  const seen = new Set<string>()
  const out: OwedReply["person"][] = []
  for (const item of items) {
    const key = item.person.id || item.person.name
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item.person)
  }
  return out
}

export const initials = (name: string): string => {
  const parts = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "?"
  const first = parts[0]![0] ?? ""
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : ""
  return (first + last).toUpperCase()
}

/** A stable hue per person so a face keeps its colour across renders. */
export const personHue = (key: string): number => {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return h % 360
}
