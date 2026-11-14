import type { TwoSelvesDuel, TwoSelvesTimelinePoint } from "@/api/twoSelves"

const time = (iso: string) => {
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? undefined : t
}

/** "Mar 2025" for an ISO date; "" when it does not parse. */
export const monthYear = (iso: string) => {
  const t = time(iso)
  return t === undefined
    ? ""
    : new Date(t).toLocaleDateString(undefined, {
        month: "short",
        year: "numeric",
      })
}

/** "Jun 19, 2025" for an ISO date; "" when it does not parse. */
export const dayMonthYear = (iso: string) => {
  const t = time(iso)
  return t === undefined
    ? ""
    : new Date(t).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
}

export interface ScrubberDot extends TwoSelvesTimelinePoint {
  /** 0..100 along the track, by date. */
  x: number
  /** Index of the round that quotes this memory, or -1. */
  round: number
}

export interface ScrubberModel {
  dots: ScrubberDot[]
  /** 0..100 position of the stance shift, or undefined without one. */
  shiftX?: number
  from: string
  to: string
  pastFrom: string
  pastTo: string
  presentFrom: string
  presentTo: string
}

/**
 * Lay the duel's memories out by date on a 0..100 track. Dots keep a small
 * inset so the first and last never sit under the track's rounded ends.
 */
export function scrubberModel(duel: TwoSelvesDuel): ScrubberModel {
  const points = duel.timeline
    .map((p) => ({ ...p, t: time(p.at) }))
    .filter((p): p is typeof p & { t: number } => p.t !== undefined)
    .sort((a, b) => a.t - b.t)
  const roundOf = new Map<string, number>()
  duel.rounds.forEach((round, index) => {
    if (!roundOf.has(round.past.pairId)) roundOf.set(round.past.pairId, index)
    if (!roundOf.has(round.present.pairId))
      roundOf.set(round.present.pairId, index)
  })
  const min = points[0]?.t ?? 0
  const max = points[points.length - 1]?.t ?? 0
  const span = Math.max(1, max - min)
  const inset = 3
  const at = (t: number) => inset + ((t - min) / span) * (100 - 2 * inset)
  const dots = points.map(({ t, ...p }) => ({
    ...p,
    x: at(t),
    round: roundOf.get(p.pairId) ?? -1,
  }))
  const shift = time(duel.shiftAt)
  const past = points.filter((p) => p.side === "past")
  const present = points.filter((p) => p.side === "present")
  return {
    dots,
    shiftX:
      shift !== undefined && points.length > 1
        ? at(Math.min(max, Math.max(min, shift)))
        : undefined,
    from: points[0]?.at ?? "",
    to: points[points.length - 1]?.at ?? "",
    pastFrom: past[0]?.at ?? "",
    pastTo: past[past.length - 1]?.at ?? "",
    presentFrom: present[0]?.at ?? "",
    presentTo: present[present.length - 1]?.at ?? "",
  }
}
