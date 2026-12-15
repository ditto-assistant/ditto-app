import { msg, type useT } from "@/i18n"
import type { MemoryMatchKind, MemoryTemporalState } from "@/types/memory"

type TranslateFn = ReturnType<typeof useT>

export interface MemoryProvenanceFields {
  matchKind?: MemoryMatchKind | string
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: MemoryTemporalState | string
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
}

export interface CorrectionBadgeInfo {
  kind: "corrects" | "corrected_by"
  label: string
  tooltip: string
  targetPairID: string
  muted: boolean
}

export interface ProvenanceBadgeInfo {
  kind:
    | "entity_bridge"
    | "date_backlink"
    | "graph_hop"
    | "descriptive_echo"
    | "relationship_chain"
    | "fuzzy_match"
    | "entity_timeline"
  label: string
  tooltip: string
}

export interface TemporalBadgeInfo {
  state: "current" | "historical" | "superseded" | "rival"
  label: string
  tooltip: string
  muted: boolean
  correctionLink?: "corrects" | "corrected_by"
}

const MAX_BRIDGE_TERM_CHARS = 24

function truncateBridgeTerm(term: string): string {
  const trimmed = term.trim()
  if (trimmed.length <= MAX_BRIDGE_TERM_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_BRIDGE_TERM_CHARS - 1).trimEnd()}…`
}

/**
 * Returns subtle provenance badge copy for multi-hop discoveries, or undefined
 * for direct / unannotated recalls so normal 1-hop items remain uncluttered.
 */
export function getProvenanceBadge(
  item: MemoryProvenanceFields,
  t: TranslateFn,
  options?: { compact?: boolean }
): ProvenanceBadgeInfo | undefined {
  const kind = item.matchKind
  if (!kind || kind === "direct") return undefined

  if (kind === "entity_bridge") {
    const rawTerm = item.bridgeTerm?.trim()
    if (rawTerm) {
      const displayTerm = truncateBridgeTerm(rawTerm)
      return {
        kind: "entity_bridge",
        label: t(msg("Linked via {{term}}"), { term: displayTerm }),
        tooltip: t(
          msg(
            "Found through a multi-hop link via {{term}} connecting related memories"
          ),
          { term: rawTerm }
        ),
      }
    }
    return {
      kind: "entity_bridge",
      label: t(msg("Entity bridge")),
      tooltip: t(
        msg(
          "Found through a shared entity connecting separate clues in your question"
        )
      ),
    }
  }

  if (kind === "date_backlink") {
    const rawDate = item.linkedDate?.trim()
    if (rawDate && !options?.compact) {
      return {
        kind: "date_backlink",
        label: t(msg("Date link · {{date}}"), { date: rawDate }),
        tooltip: t(
          msg("Linked through an explicit date reference ({{date}})"),
          {
            date: rawDate,
          }
        ),
      }
    }
    return {
      kind: "date_backlink",
      label: t(msg("Date link")),
      tooltip: rawDate
        ? t(msg("Linked through an explicit date reference ({{date}})"), {
            date: rawDate,
          })
        : t(msg("Linked through an explicit date reference")),
    }
  }

  if (kind === "graph_hop") {
    return {
      kind: "graph_hop",
      label: t(msg("Multi-hop")),
      tooltip: t(
        msg("Surfaced via related memories connected in your memory graph")
      ),
    }
  }

  if (kind === "descriptive_echo") {
    const rawPhrase = item.bridgeTerm?.trim()
    if (rawPhrase && !options?.compact) {
      const displayPhrase = truncateBridgeTerm(rawPhrase)
      return {
        kind: "descriptive_echo",
        label: t(msg("Similar phrase · {{term}}"), { term: displayPhrase }),
        tooltip: t(msg("Found via a shared descriptive phrase (“{{term}}”)"), {
          term: rawPhrase,
        }),
      }
    }
    return {
      kind: "descriptive_echo",
      label: t(msg("Similar phrase")),
      tooltip: rawPhrase
        ? t(msg("Found via a shared descriptive phrase (“{{term}}”)"), {
            term: rawPhrase,
          })
        : t(
            msg("Found via a shared descriptive phrase across related memories")
          ),
    }
  }

  if (kind === "relationship_chain") {
    const rawChain = item.bridgeTerm?.trim()
    if (rawChain && !options?.compact) {
      const displayChain = truncateBridgeTerm(rawChain)
      return {
        kind: "relationship_chain",
        label: t(msg("Relationship chain · {{term}}"), { term: displayChain }),
        tooltip: t(msg("Resolved through a relationship chain ({{term}})"), {
          term: rawChain,
        }),
      }
    }
    return {
      kind: "relationship_chain",
      label: t(msg("Relationship chain")),
      tooltip: rawChain
        ? t(msg("Resolved through a relationship chain ({{term}})"), {
            term: rawChain,
          })
        : t(msg("Resolved across connected relationship memories")),
    }
  }

  if (kind === "fuzzy_match") {
    const rawTerm = item.bridgeTerm?.trim()
    if (rawTerm && !options?.compact) {
      const displayTerm = truncateBridgeTerm(rawTerm)
      return {
        kind: "fuzzy_match",
        label: t(msg("Fuzzy match · {{term}}"), { term: displayTerm }),
        tooltip: t(
          msg("Matched via spelling or spoken-code normalization ({{term}})"),
          { term: rawTerm }
        ),
      }
    }
    return {
      kind: "fuzzy_match",
      label: t(msg("Fuzzy match")),
      tooltip: rawTerm
        ? t(
            msg("Matched via spelling or spoken-code normalization ({{term}})"),
            { term: rawTerm }
          )
        : t(
            msg(
              "Matched despite a spelling or spoken-code variation in the query"
            )
          ),
    }
  }

  if (kind === "entity_timeline") {
    const rawEntity = item.bridgeTerm?.trim()
    if (rawEntity && !options?.compact) {
      const displayEntity = truncateBridgeTerm(rawEntity)
      return {
        kind: "entity_timeline",
        label: t(msg("Timeline · {{entity}}"), { entity: displayEntity }),
        tooltip: t(
          msg(
            "Assembled in chronological order for {{entity}} to capture updates or departures"
          ),
          { entity: rawEntity }
        ),
      }
    }
    return {
      kind: "entity_timeline",
      label: t(msg("Entity timeline")),
      tooltip: rawEntity
        ? t(
            msg(
              "Assembled in chronological order for {{entity}} to capture updates or departures"
            ),
            { entity: rawEntity }
          )
        : t(
            msg(
              "Assembled in chronological order to capture updates or departures"
            )
          ),
    }
  }

  return undefined
}

/**
 * Returns explicit addressed-correction badge metadata when a memory is
 * deterministically bound to an earlier or later exact-target memory, or
 * undefined when no explicit correction link is present.
 */
export function getCorrectionBadge(
  item: MemoryProvenanceFields,
  t: TranslateFn
): CorrectionBadgeInfo | undefined {
  const correctedBy = item.correctedByMemoryID?.trim()
  if (correctedBy) {
    return {
      kind: "corrected_by",
      label: t(msg("Corrected by later note")),
      tooltip: t(
        msg(
          "Explicitly corrected by a later addressed update under this exact name"
        )
      ),
      targetPairID: correctedBy,
      muted: true,
    }
  }

  const corrects = item.correctsMemoryID?.trim()
  if (corrects) {
    return {
      kind: "corrects",
      label: t(msg("Corrects earlier note")),
      tooltip: t(
        msg("Explicitly corrects an earlier memory under the same exact name")
      ),
      targetPairID: corrects,
      muted: false,
    }
  }

  return undefined
}

/**
 * True when any item in a recall set has earlier/superseded/rival state or an
 * explicit addressed correction link, making a "Latest" badge on the current
 * item informative rather than noisy.
 */
export function hasChronologicalTrailContext(
  items: readonly MemoryProvenanceFields[]
): boolean {
  return items.some(
    (item) =>
      item.temporalState === "superseded" ||
      item.temporalState === "historical" ||
      item.temporalState === "rival" ||
      Boolean(item.correctsMemoryID?.trim()) ||
      Boolean(item.correctedByMemoryID?.trim())
  )
}

/**
 * Returns subtle chronological state badge copy, or undefined when the memory
 * is standalone or has no temporal trail metadata. Explicit exact-target
 * correction links surface "Corrects earlier note" / "Corrected by later note"
 * in place of generic supersession copy so the UI stays uncluttered.
 */
export function getTemporalBadge(
  item: MemoryProvenanceFields,
  hasTrailContext: boolean,
  t: TranslateFn
): TemporalBadgeInfo | undefined {
  const correction = getCorrectionBadge(item, t)
  if (correction) {
    const stale =
      item.temporalState === "superseded" || item.temporalState === "historical"
    if (!stale || correction.kind === "corrected_by") {
      return {
        state: correction.kind === "corrected_by" ? "superseded" : "current",
        label: correction.label,
        tooltip: correction.tooltip,
        muted: correction.muted,
        correctionLink: correction.kind,
      }
    }
  }

  const state = item.temporalState
  if (!state) return undefined

  if (state === "superseded") {
    return {
      state: "superseded",
      label: t(msg("Updated later")),
      tooltip: t(
        msg("A newer memory updated or corrected this earlier detail")
      ),
      muted: true,
    }
  }

  if (state === "historical") {
    return {
      state: "historical",
      label: t(msg("Earlier")),
      tooltip: t(msg("Earlier event in this topic's timeline")),
      muted: true,
    }
  }

  if (state === "rival") {
    return {
      state: "rival",
      label: t(msg("Alternate")),
      tooltip: t(
        msg("Competing note from the same timeframe — review alongside updates")
      ),
      muted: true,
    }
  }

  if (state === "current" && hasTrailContext) {
    return {
      state: "current",
      label: t(msg("Latest")),
      tooltip: t(msg("Most recent state in this topic's timeline")),
      muted: false,
    }
  }

  return undefined
}
