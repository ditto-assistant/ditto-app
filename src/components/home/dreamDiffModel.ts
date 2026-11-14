import type {
  DreamDiffChangeset,
  DreamDiffItem,
  DreamDiffKind,
} from "@/api/dreamDiff"

/** One line of a hunk: what happens to a memory if the item is accepted. */
export type DiffLineRole = "keep" | "retire" | "context" | "choice"

export type DiffLine = {
  pairID: string
  text: string
  at?: string
  missing: boolean
  role: DiffLineRole
}

/**
 * The lines a hunk draws. `keep` is the memory a merge or contradiction
 * keeps (for a contradiction, the one the person picked); every other memory
 * of those kinds is retired. A stale item retires its one memory; a promote
 * item's memories stay as they are (context).
 */
export function diffLines(item: DreamDiffItem, keep?: string): DiffLine[] {
  const kept = keep ?? item.keepPairID
  return item.sources.map((source) => {
    let role: DiffLineRole
    switch (item.kind) {
      case "merge":
      case "contradiction":
        role = source.pairID === kept ? "keep" : "retire"
        break
      case "stale":
        role = "retire"
        break
      default:
        role = "context"
    }
    return {
      pairID: source.pairID,
      text: source.text,
      at: source.at,
      missing: !!source.missing,
      role,
    }
  })
}

export const diffSign = (role: DiffLineRole) =>
  role === "retire" ? "-" : role === "keep" ? "=" : "~"

/** Order the card summary reads in, largest first. */
export const KIND_ORDER: DreamDiffKind[] = [
  "merge",
  "contradiction",
  "stale",
  "promote",
]

/** Per-kind counts of the items still waiting for a decision. */
export function pendingCounts(changeset: DreamDiffChangeset) {
  const counts: Record<DreamDiffKind, number> = {
    merge: 0,
    contradiction: 0,
    stale: 0,
    promote: 0,
  }
  for (const item of changeset.items) {
    if (item.status === "pending") counts[item.kind] += 1
  }
  return counts
}

export const decidedCount = (changeset: DreamDiffChangeset) =>
  changeset.items.filter((item) => item.status !== "pending").length

/** "Mar 2", with the year only when it is not this year. */
export function shortDate(iso: string | undefined, now = new Date()) {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  })
}

/** "Mar" for a contradiction's choice buttons. */
export function monthName(iso: string | undefined) {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, { month: "long" })
}

/** Whether a run happened during the night before `now` (or later). */
export function ranLastNight(iso: string, now = new Date()) {
  const ran = new Date(iso)
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - 1)
  cutoff.setHours(18, 0, 0, 0)
  return ran.getTime() >= cutoff.getTime()
}
