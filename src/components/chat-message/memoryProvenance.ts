import { msg, type useT } from "@/i18n"
import type {
  DisambiguatedName,
  MemoryMatchKind,
  MemoryTemporalState,
} from "@/types/memory"

type TranslateFn = ReturnType<typeof useT>

export interface MemoryProvenanceFields {
  matchKind?: MemoryMatchKind | string
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: MemoryTemporalState | string
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
  disambiguated_names?: readonly DisambiguatedName[]
}

export interface DisambiguationHintInfo {
  mention: string
  resolvedFullName: string
  label: string
  tooltip: string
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
    | "temporal_anchor"
    | "taxonomic_match"
    | "canonical_gloss"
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

function trimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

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
    const rawTerm = trimString(item.bridgeTerm)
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
    const rawDate = trimString(item.linkedDate)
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
    const rawPhrase = trimString(item.bridgeTerm)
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
    const rawChain = trimString(item.bridgeTerm)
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
    const rawTerm = trimString(item.bridgeTerm)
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
    const rawEntity = trimString(item.bridgeTerm)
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

  if (kind === "temporal_anchor") {
    const rawAnchor = trimString(item.bridgeTerm)
    const rawDate = trimString(item.linkedDate)
    if (rawAnchor && !options?.compact) {
      const displayAnchor = truncateBridgeTerm(rawAnchor)
      return {
        kind: "temporal_anchor",
        label: t(msg("Timeline anchor · {{term}}"), { term: displayAnchor }),
        tooltip: rawDate
          ? t(
              msg(
                "Surfaced via relative timeline anchor (“{{term}}”, {{date}})"
              ),
              {
                term: rawAnchor,
                date: rawDate,
              }
            )
          : t(msg("Surfaced via relative timeline anchor (“{{term}}”)"), {
              term: rawAnchor,
            }),
      }
    }
    if (rawDate && !options?.compact) {
      return {
        kind: "temporal_anchor",
        label: t(msg("Timeline anchor · {{date}}"), { date: rawDate }),
        tooltip: t(msg("Anchored to same-session calendar date ({{date}})"), {
          date: rawDate,
        }),
      }
    }
    return {
      kind: "temporal_anchor",
      label: t(msg("Timeline anchor")),
      tooltip: rawAnchor
        ? t(msg("Surfaced via relative timeline anchor (“{{term}}”)"), {
            term: rawAnchor,
          })
        : rawDate
          ? t(msg("Anchored to same-session calendar date ({{date}})"), {
              date: rawDate,
            })
          : t(
              msg(
                "Surfaced alongside a relative timeline anchor in chronological order"
              )
            ),
    }
  }

  if (kind === "taxonomic_match") {
    const rawLabel = trimString(item.bridgeTerm)
    if (rawLabel && !options?.compact) {
      const displayLabel = truncateBridgeTerm(rawLabel)
      return {
        kind: "taxonomic_match",
        label: t(msg("Category · {{term}}"), { term: displayLabel }),
        tooltip: t(msg("Matched via category label (“{{term}}”)"), {
          term: rawLabel,
        }),
      }
    }
    return {
      kind: "taxonomic_match",
      label: t(msg("Category match")),
      tooltip: rawLabel
        ? t(msg("Matched via category label (“{{term}}”)"), { term: rawLabel })
        : t(msg("Matched via a broader category or region label")),
    }
  }

  if (kind === "canonical_gloss") {
    const rawTerm = trimString(item.bridgeTerm)
    if (rawTerm && !options?.compact) {
      const displayTerm = truncateBridgeTerm(rawTerm)
      return {
        kind: "canonical_gloss",
        label: t(msg("Alternate form · {{term}}"), { term: displayTerm }),
        tooltip: t(msg("Matched via standard alternate form (“{{term}}”)"), {
          term: rawTerm,
        }),
      }
    }
    return {
      kind: "canonical_gloss",
      label: t(msg("Alternate form")),
      tooltip: rawTerm
        ? t(msg("Matched via standard alternate form (“{{term}}”)"), {
            term: rawTerm,
          })
        : t(msg("Matched via a standard symbol or alternate form")),
    }
  }

  return undefined
}

const MAX_DISAMBIGUATION_HINTS = 3

/**
 * Returns lightweight, deduplicated person-disambiguation hints (e.g.
 * "Alex → Alex Chen") when a recalled memory carries context-inferred
 * disambiguated_names, or an empty array when absent so plain memories stay
 * completely uncluttered.
 */
export function getDisambiguationHints(
  item: MemoryProvenanceFields,
  t: TranslateFn
): DisambiguationHintInfo[] {
  const raw = item.disambiguated_names
  if (!Array.isArray(raw) || raw.length === 0) return []

  const seen = new Set<string>()
  const out: DisambiguationHintInfo[] = []
  for (const entry of raw) {
    const mention = trimString(entry?.mention)
    const fullName = trimString(entry?.resolved_full_name)
    if (!mention || !fullName) continue
    if (mention.toLowerCase() === fullName.toLowerCase()) continue
    const key = `${mention.toLowerCase()}\0${fullName.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      mention,
      resolvedFullName: fullName,
      label: `${mention} → ${fullName}`,
      tooltip: t(
        msg("Context hint: “{{mention}}” likely refers to {{fullName}}"),
        { mention, fullName }
      ),
    })
    if (out.length >= MAX_DISAMBIGUATION_HINTS) break
  }
  return out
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
  const correctedBy = trimString(item.correctedByMemoryID)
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

  const corrects = trimString(item.correctsMemoryID)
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
