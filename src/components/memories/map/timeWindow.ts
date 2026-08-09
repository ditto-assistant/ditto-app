// Time-window filtering for the Atlas scrubber.
//
// Kept framework-free and separate from MemoryMapView because the same rule is
// applied in two places that must never disagree: the Sigma node/edge reducers
// (which decide what is drawn) and the "N of M subjects in range" readout. If
// those two drifted, the control would lie about what it just did.

/** Inclusive [startMs, endMs] filter window. */
export type TimeWindow = [number, number]

/** A subject's memory span as epoch ms, or null when it has no dated memories. */
export type SubjectSpan = [number, number]

/**
 * Parse a node's firstSeen/lastSeen into a span.
 *
 * Tolerates one bound being missing (a subject with a single dated memory can
 * come back with only one end) by collapsing to a point. Returns null when
 * neither bound is usable — the caller must treat that as "undated", which is
 * NOT the same as "outside the window".
 */
export function parseSpan(
  firstSeen: string | number | undefined,
  lastSeen: string | number | undefined
): SubjectSpan | null {
  const f = toMs(firstSeen)
  const l = toMs(lastSeen)
  if (f === null && l === null) return null
  const lo = f ?? (l as number)
  const hi = l ?? (f as number)
  // Defensive: a backend that ever returned them swapped shouldn't invert the
  // span and silently hide the subject at every window position.
  return lo <= hi ? [lo, hi] : [hi, lo]
}

function toMs(value: string | number | undefined): number | null {
  if (value === undefined || value === null) return null
  const ms = typeof value === "number" ? value : Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/**
 * Should this subject be hidden by the scrubber?
 *
 * Two deliberate rules:
 *  1. An undated subject is NEVER hidden — missing data is not evidence that it
 *     falls outside the window, and hiding it would make the atlas look emptier
 *     than it really is.
 *  2. The test is span OVERLAP, not containment, so a long-running thread stays
 *     visible while you scrub inside its span rather than vanishing the instant
 *     either end leaves the window.
 */
export function isOutsideWindow(
  span: SubjectSpan | null,
  window: TimeWindow | null
): boolean {
  if (!window || !span) return false
  return span[1] < window[0] || span[0] > window[1]
}

/** Minimum domain width, so a single-instant corpus still yields a usable range. */
const MIN_DOMAIN_MS = 86_400_000

/**
 * The full [earliest, latest] range across every dated node, or null when the
 * graph has no dated memories at all (the scrubber then hides itself).
 */
export function computeTimeDomain(
  nodes: ReadonlyArray<{ firstSeen?: string; lastSeen?: string }>
): TimeWindow | null {
  let lo = Infinity
  let hi = -Infinity
  for (const n of nodes) {
    const span = parseSpan(n.firstSeen, n.lastSeen)
    if (!span) continue
    if (span[0] < lo) lo = span[0]
    if (span[1] > hi) hi = span[1]
  }
  if (lo === Infinity || hi === -Infinity) return null
  if (hi - lo < MIN_DOMAIN_MS) {
    const pad = MIN_DOMAIN_MS / 2
    return [lo - pad, hi + pad]
  }
  return [lo, hi]
}

/** How many nodes survive the window — the readout's number, by the same rule. */
export function countInWindow(
  nodes: ReadonlyArray<{ firstSeen?: string; lastSeen?: string }>,
  window: TimeWindow | null
): number {
  if (!window) return nodes.length
  let n = 0
  for (const node of nodes) {
    if (!isOutsideWindow(parseSpan(node.firstSeen, node.lastSeen), window)) n++
  }
  return n
}
