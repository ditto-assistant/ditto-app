import type { Rewind } from "@/api/rewind"
import { msg } from "@/i18n"

/** The story's cards, in order. Each narrative card appears only with data. */
export type RewindCardKind =
  | "total"
  | "subjects"
  | "person"
  | "changed"
  | "goal"
  | "week"
  | "question"
  | "outro"

/**
 * One brand-kit palette per card. Rewind is the one surface where loud is
 * allowed, so each card wears a whole palette (canvas, ink, action, paper)
 * rather than an accent: the five kit palettes in both modes, never a
 * hand-picked colour.
 */
export const CARD_THEMES: Record<
  RewindCardKind,
  { theme: string; mode: "light" | "dark" }
> = {
  total: { theme: "vermilion", mode: "dark" },
  subjects: { theme: "signal", mode: "dark" },
  person: { theme: "tide", mode: "light" },
  changed: { theme: "parchment", mode: "light" },
  goal: { theme: "carbon", mode: "dark" },
  week: { theme: "signal", mode: "light" },
  question: { theme: "tide", mode: "dark" },
  outro: { theme: "vermilion", mode: "light" },
}

/** How long a card stays before the story moves on by itself. */
export const CARD_MS = 6500

export function storyCards(r: Rewind): RewindCardKind[] {
  const cards: RewindCardKind[] = ["total"]
  if (r.subjects.length > 0) cards.push("subjects")
  if (r.person) cards.push("person")
  if (r.changedMind) cards.push("changed")
  if (r.droppedGoal) cards.push("goal")
  if (r.busiestWeek && r.busiestWeek.count > 0) cards.push("week")
  if (r.repeatedQuestion) cards.push("question")
  cards.push("outro")
  return cards
}

/** Source keys the backend folds memories into (`rewind.sourceKey`). */
const SOURCE_LABELS: Record<string, string> = {
  chat: msg("Chats with Ditto"),
  telegram: msg("Telegram"),
  slack: msg("Slack"),
  discord: msg("Discord"),
  mcp: msg("Other AI tools"),
  import: msg("Imported history"),
}

/** A `msg()` source string for known sources; the raw key otherwise. */
export function sourceLabel(key: string): { text: string; known: boolean } {
  const known = SOURCE_LABELS[key]
  return known ? { text: known, known: true } : { text: key, known: false }
}

/** Shares that add up to 100 (largest remainder), for the source bar. */
export function sourceShares(
  sources: { key: string; count: number }[],
  limit = 4
): { key: string; count: number; pct: number }[] {
  const total = sources.reduce((sum, s) => sum + s.count, 0)
  if (total <= 0) return []
  const head = sources.slice(0, limit)
  const rest = sources.slice(limit).reduce((sum, s) => sum + s.count, 0)
  const rows = rest > 0 ? [...head, { key: "other", count: rest }] : head
  const raw = rows.map((r) => (r.count / total) * 100)
  const floors = raw.map(Math.floor)
  let left = 100 - floors.reduce((a, b) => a + b, 0)
  const order = raw
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac)
  for (const { i } of order) {
    if (left <= 0) break
    floors[i] += 1
    left -= 1
  }
  return rows.map((r, i) => ({ ...r, pct: floors[i] }))
}

/** Sparkline geometry for weekly counts in a w×h box. */
export function sparkline(
  weeks: { key: string; count: number }[],
  w: number,
  h: number,
  pad = 6
): { line: string; area: string; peak?: { x: number; y: number } } {
  if (weeks.length === 0) return { line: "", area: "" }
  const max = Math.max(1, ...weeks.map((wk) => wk.count))
  const step = weeks.length > 1 ? (w - pad * 2) / (weeks.length - 1) : 0
  let peak: { x: number; y: number } | undefined
  let peakCount = -1
  const points = weeks.map((wk, i) => {
    const x = pad + i * step
    const y = h - pad - (wk.count / max) * (h - pad * 2)
    if (wk.count > peakCount) {
      peakCount = wk.count
      peak = { x, y }
    }
    return [x, y] as const
  })
  const line = points
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(" ")
  const first = points[0]
  const last = points[points.length - 1]
  const area = `${line} L${last[0].toFixed(1)} ${h - pad} L${first[0].toFixed(1)} ${h - pad} Z`
  return { line, area, peak }
}

/** "Jonah Park" → "J. P." so a shared image names nobody. */
export function initials(label: string): string {
  return label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((part) => `${part[0]!.toUpperCase()}.`)
    .join(" ")
}

/** A week key (Monday, "2026-03-09") as a local, zone-free date. */
export function weekDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y!, (m ?? 1) - 1, d ?? 1)
}

export function shortDate(value: string | Date, withYear = false): string {
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  })
}

/** Rounded, readable big numbers: 1,284 stays exact; 12,400 too. */
export function bigNumber(n: number): string {
  return new Intl.NumberFormat().format(n)
}

/** Days between two instants, rounded down, never negative. */
export function daysBetween(from: string, to: string): number {
  const ms = new Date(to).getTime() - new Date(from).getTime()
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : 0
}
