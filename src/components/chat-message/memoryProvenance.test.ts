import { describe, expect, it } from "vitest"
import { MemorySchema } from "@/api/memories"
import {
  getCorrectionBadge,
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "./memoryProvenance"

const t = ((template: string, params?: Record<string, unknown>) => {
  if (!params) return template
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    String(params[key] ?? "")
  )
}) as Parameters<typeof getProvenanceBadge>[1]

describe("memoryProvenance", () => {
  it("omits provenance badge when matchKind is absent, direct, or unknown", () => {
    expect(getProvenanceBadge({}, t)).toBeUndefined()
    expect(getProvenanceBadge({ matchKind: "direct" }, t)).toBeUndefined()
    expect(
      getProvenanceBadge({ matchKind: "unknown_future" }, t)
    ).toBeUndefined()
  })

  it("formats entity_bridge with truncated display and full tooltip", () => {
    const badge = getProvenanceBadge(
      {
        matchKind: "entity_bridge",
        bridgeTerm: "Cedarpoint Cardiology Institute",
      },
      t
    )
    expect(badge?.kind).toBe("entity_bridge")
    expect(badge?.label).toBe("Linked via Cedarpoint Cardiology I…")
    expect(badge?.tooltip).toContain("Cedarpoint Cardiology Institute")

    const fallback = getProvenanceBadge({ matchKind: "entity_bridge" }, t)
    expect(fallback?.label).toBe("Entity bridge")
  })

  it("formats date_backlink in full and compact modes", () => {
    const full = getProvenanceBadge(
      { matchKind: "date_backlink", linkedDate: "2026-03-14" },
      t
    )
    expect(full?.label).toBe("Date link · 2026-03-14")
    expect(full?.tooltip).toContain("2026-03-14")

    const compact = getProvenanceBadge(
      { matchKind: "date_backlink", linkedDate: "2026-03-14" },
      t,
      { compact: true }
    )
    expect(compact?.label).toBe("Date link")
    expect(compact?.tooltip).toContain("2026-03-14")
  })

  it("formats graph_hop as Multi-hop", () => {
    const badge = getProvenanceBadge({ matchKind: "graph_hop" }, t)
    expect(badge?.kind).toBe("graph_hop")
    expect(badge?.label).toBe("Multi-hop")
  })

  it("formats descriptive_echo, relationship_chain, and fuzzy_match in full and compact modes", () => {
    const echoFull = getProvenanceBadge(
      {
        matchKind: "descriptive_echo",
        bridgeTerm: "leaking shutoff valve under the sink",
      },
      t
    )
    expect(echoFull?.kind).toBe("descriptive_echo")
    expect(echoFull?.label).toBe("Similar phrase · leaking shutoff valve u…")
    expect(echoFull?.tooltip).toContain("leaking shutoff valve under the sink")

    const echoCompact = getProvenanceBadge(
      {
        matchKind: "descriptive_echo",
        bridgeTerm: "leaking shutoff valve under the sink",
      },
      t,
      { compact: true }
    )
    expect(echoCompact?.label).toBe("Similar phrase")

    const chainFull = getProvenanceBadge(
      {
        matchKind: "relationship_chain",
        bridgeTerm: "Elena → Maya Chen",
      },
      t
    )
    expect(chainFull?.kind).toBe("relationship_chain")
    expect(chainFull?.label).toBe("Relationship chain · Elena → Maya Chen")
    expect(chainFull?.tooltip).toContain("Elena → Maya Chen")

    const chainCompact = getProvenanceBadge(
      { matchKind: "relationship_chain", bridgeTerm: "Elena → Maya Chen" },
      t,
      { compact: true }
    )
    expect(chainCompact?.label).toBe("Relationship chain")

    const fuzzyFull = getProvenanceBadge(
      { matchKind: "fuzzy_match", bridgeTerm: "3753" },
      t
    )
    expect(fuzzyFull?.kind).toBe("fuzzy_match")
    expect(fuzzyFull?.label).toBe("Fuzzy match · 3753")
    expect(fuzzyFull?.tooltip).toContain("3753")

    const fuzzyCompact = getProvenanceBadge(
      { matchKind: "fuzzy_match", bridgeTerm: "3753" },
      t,
      { compact: true }
    )
    expect(fuzzyCompact?.label).toBe("Fuzzy match")

    const timelineFull = getProvenanceBadge(
      { matchKind: "entity_timeline", bridgeTerm: "Maya Lin" },
      t
    )
    expect(timelineFull?.kind).toBe("entity_timeline")
    expect(timelineFull?.label).toBe("Timeline · Maya Lin")
    expect(timelineFull?.tooltip).toContain("Maya Lin")

    const timelineCompact = getProvenanceBadge(
      { matchKind: "entity_timeline", bridgeTerm: "Maya Lin" },
      t,
      { compact: true }
    )
    expect(timelineCompact?.label).toBe("Entity timeline")

    const timelineFallback = getProvenanceBadge(
      { matchKind: "entity_timeline" },
      t
    )
    expect(timelineFallback?.label).toBe("Entity timeline")
  })

  it("shows Latest only when chronological trail context exists and mutes superseded/historical", () => {
    expect(
      getTemporalBadge({ temporalState: "current" }, false, t)
    ).toBeUndefined()

    const latest = getTemporalBadge({ temporalState: "current" }, true, t)
    expect(latest?.label).toBe("Latest")
    expect(latest?.muted).toBe(false)

    const superseded = getTemporalBadge(
      { temporalState: "superseded" },
      true,
      t
    )
    expect(superseded?.label).toBe("Updated later")
    expect(superseded?.muted).toBe(true)

    const historical = getTemporalBadge(
      { temporalState: "historical" },
      true,
      t
    )
    expect(historical?.label).toBe("Earlier")
    expect(historical?.muted).toBe(true)

    const rival = getTemporalBadge({ temporalState: "rival" }, true, t)
    expect(rival?.label).toBe("Alternate")
    expect(rival?.muted).toBe(true)

    expect(hasChronologicalTrailContext([{ temporalState: "current" }])).toBe(
      false
    )
    expect(
      hasChronologicalTrailContext([
        { temporalState: "current" },
        { temporalState: "superseded" },
      ])
    ).toBe(true)
  })

  it("parses additive provenance fields in MemorySchema and ignores unknown enum values safely", () => {
    const parsed = MemorySchema.parse({
      id: "pair-1",
      timestamp: "2026-05-01T12:00:00Z",
      matchKind: "entity_bridge",
      bridgeTerm: "Cedarpoint Clinic",
      linkedDate: "2026-03-14",
      temporalState: "superseded",
      supersededBy: "pair-2",
      seedMemories: [
        {
          pairID: "seed-1",
          matchKind: "date_backlink",
          linkedDate: "2026-03-14",
          temporalState: "current",
        },
        {
          pairID: "seed-echo",
          matchKind: "descriptive_echo",
          bridgeTerm: "leaking shutoff valve under the sink",
        },
        {
          pairID: "seed-chain",
          matchKind: "relationship_chain",
          bridgeTerm: "Elena → Maya Chen",
        },
        {
          pairID: "seed-fuzzy",
          matchKind: "fuzzy_match",
          bridgeTerm: "3753",
        },
        {
          pairID: "seed-timeline",
          matchKind: "entity_timeline",
          bridgeTerm: "Maya Lin",
        },
        {
          pairID: "seed-future",
          matchKind: "future_kind_v9",
          temporalState: "future_state_v9",
        },
      ],
      retrievalMetadata: {
        w1Similarity: 0.6,
        w2Recency: 0.25,
        w3Frequency: 0.15,
        predictedIntent: "semantic",
        multiHopHits: 2,
      },
    })

    expect(parsed.matchKind).toBe("entity_bridge")
    expect(parsed.bridgeTerm).toBe("Cedarpoint Clinic")
    expect(parsed.temporalState).toBe("superseded")
    expect(parsed.supersededBy).toBe("pair-2")
    expect(parsed.seedMemories?.[0].matchKind).toBe("date_backlink")
    expect(parsed.seedMemories?.[0].linkedDate).toBe("2026-03-14")
    expect(parsed.seedMemories?.[1].matchKind).toBe("descriptive_echo")
    expect(parsed.seedMemories?.[2].matchKind).toBe("relationship_chain")
    expect(parsed.seedMemories?.[3].matchKind).toBe("fuzzy_match")
    expect(parsed.seedMemories?.[4].matchKind).toBe("entity_timeline")
    expect(parsed.seedMemories?.[5].matchKind).toBeUndefined()
    expect(parsed.seedMemories?.[5].temporalState).toBeUndefined()
    expect(parsed.retrievalMetadata?.multiHopHits).toBe(2)
  })

  it("returns explicit exact-target correction cues without cluttering unlinked notes", () => {
    expect(getCorrectionBadge({}, t)).toBeUndefined()
    expect(
      getCorrectionBadge({ temporalState: "superseded" }, t)
    ).toBeUndefined()

    const corrects = getCorrectionBadge({ correctsMemoryID: "orig-1" }, t)
    expect(corrects?.kind).toBe("corrects")
    expect(corrects?.label).toBe("Corrects earlier note")
    expect(corrects?.muted).toBe(false)
    expect(corrects?.targetPairID).toBe("orig-1")

    const correctedBy = getCorrectionBadge({ correctedByMemoryID: "corr-2" }, t)
    expect(correctedBy?.kind).toBe("corrected_by")
    expect(correctedBy?.label).toBe("Corrected by later note")
    expect(correctedBy?.muted).toBe(true)
    expect(correctedBy?.targetPairID).toBe("corr-2")

    // Temporal badge surfaces explicit correction copy in place of generic supersession.
    const temporalCorr = getTemporalBadge(
      { temporalState: "current", correctsMemoryID: "orig-1" },
      true,
      t
    )
    expect(temporalCorr?.label).toBe("Corrects earlier note")
    expect(temporalCorr?.correctionLink).toBe("corrects")
    expect(temporalCorr?.muted).toBe(false)

    const temporalSup = getTemporalBadge(
      {
        temporalState: "superseded",
        supersededBy: "corr-2",
        correctedByMemoryID: "corr-2",
      },
      true,
      t
    )
    expect(temporalSup?.label).toBe("Corrected by later note")
    expect(temporalSup?.correctionLink).toBe("corrected_by")
    expect(temporalSup?.muted).toBe(true)

    // A stale correction (correctsMemoryID combined with superseded/historical)
    // must keep its muted stale state instead of showing current-style copy.
    const staleSuperseded = getTemporalBadge(
      { temporalState: "superseded", correctsMemoryID: "orig-1" },
      true,
      t
    )
    expect(staleSuperseded?.state).toBe("superseded")
    expect(staleSuperseded?.label).toBe("Updated later")
    expect(staleSuperseded?.muted).toBe(true)
    expect(staleSuperseded?.correctionLink).toBeUndefined()

    const staleHistorical = getTemporalBadge(
      { temporalState: "historical", correctsMemoryID: "orig-1" },
      true,
      t
    )
    expect(staleHistorical?.state).toBe("historical")
    expect(staleHistorical?.label).toBe("Earlier")
    expect(staleHistorical?.muted).toBe(true)
    expect(staleHistorical?.correctionLink).toBeUndefined()

    expect(hasChronologicalTrailContext([{ correctsMemoryID: "orig-1" }])).toBe(
      true
    )

    const parsed = MemorySchema.parse({
      id: "corr-pair",
      timestamp: "2026-05-02T12:00:00Z",
      correctsMemoryID: "orig-1",
      seedMemories: [
        {
          pairID: "orig-1",
          correctedByMemoryID: "corr-pair",
          temporalState: "superseded",
        },
        {
          pairID: "corr-pair",
          correctsMemoryID: "orig-1",
          temporalState: "current",
        },
      ],
    })
    expect(parsed.correctsMemoryID).toBe("orig-1")
    expect(parsed.seedMemories?.[0].correctedByMemoryID).toBe("corr-pair")
    expect(parsed.seedMemories?.[1].correctsMemoryID).toBe("orig-1")
  })

  it("formats temporal_anchor badges and disambiguated_names hints with graceful fallback when absent", () => {
    const fullAnchor = getProvenanceBadge(
      { matchKind: "temporal_anchor", bridgeTerm: "moved to Austin" },
      t
    )
    expect(fullAnchor?.kind).toBe("temporal_anchor")
    expect(fullAnchor?.label).toBe("Timeline anchor · moved to Austin")
    expect(fullAnchor?.tooltip).toContain("moved to Austin")

    const compactAnchor = getProvenanceBadge(
      { matchKind: "temporal_anchor", bridgeTerm: "moved to Austin" },
      t,
      { compact: true }
    )
    expect(compactAnchor?.label).toBe("Timeline anchor")
    expect(compactAnchor?.tooltip).toContain("moved to Austin")

    const fallbackAnchor = getProvenanceBadge(
      { matchKind: "temporal_anchor" },
      t
    )
    expect(fallbackAnchor?.label).toBe("Timeline anchor")
    expect(fallbackAnchor?.tooltip).toContain("chronological order")

    // Disambiguation hints: empty when absent, deduplicated and capped when present.
    expect(getDisambiguationHints({}, t)).toEqual([])
    expect(getDisambiguationHints({ disambiguated_names: [] }, t)).toEqual([])

    const hints = getDisambiguationHints(
      {
        disambiguated_names: [
          { mention: "Alex", resolved_full_name: "Alex Chen" },
          { mention: "Alex", resolved_full_name: "Alex Chen" },
          { mention: " ", resolved_full_name: "Skipped Blank" },
          { mention: "Sam", resolved_full_name: "Sam" },
          { mention: "Jordan", resolved_full_name: "Jordan Patel" },
        ],
      },
      t
    )
    expect(hints).toHaveLength(2)
    expect(hints[0].label).toBe("Alex → Alex Chen")
    expect(hints[0].tooltip).toContain("Alex Chen")
    expect(hints[1].label).toBe("Jordan → Jordan Patel")

    // MemorySchema parses temporal_anchor and disambiguated_names and tolerates absence/malformed entries.
    const parsed = MemorySchema.parse({
      id: "anchor-pair",
      timestamp: "2026-05-03T12:00:00Z",
      matchKind: "temporal_anchor",
      disambiguated_names: [
        { mention: "Alex", resolved_full_name: "Alex Chen" },
      ],
      seedMemories: [
        {
          pairID: "seed-anchor",
          matchKind: "temporal_anchor",
          bridgeTerm: "moved to Austin",
          disambiguated_names: [
            { mention: "Alex", resolved_full_name: "Alex Rivera" },
          ],
        },
        {
          pairID: "seed-legacy",
        },
      ],
    })
    expect(parsed.matchKind).toBe("temporal_anchor")
    expect(parsed.disambiguated_names).toEqual([
      { mention: "Alex", resolved_full_name: "Alex Chen" },
    ])
    expect(parsed.seedMemories?.[0].matchKind).toBe("temporal_anchor")
    expect(parsed.seedMemories?.[0].disambiguated_names).toEqual([
      { mention: "Alex", resolved_full_name: "Alex Rivera" },
    ])
    expect(parsed.seedMemories?.[1].matchKind).toBeUndefined()
    expect(parsed.seedMemories?.[1].disambiguated_names).toBeUndefined()

    // A malformed disambiguation entry recovers per-entry without dropping valid neighbors.
    const partialMalformed = MemorySchema.parse({
      id: "malformed-hint-pair",
      timestamp: "2026-05-03T12:00:00Z",
      disambiguated_names: [
        { mention: 123, resolved_full_name: null },
        "not-an-object",
        { mention: "Alex", resolved_full_name: "Alex Chen" },
      ],
      seedMemories: [
        {
          pairID: "seed-partial",
          disambiguated_names: [
            { mention: "BrokenOnly" },
            { mention: "Sam", resolved_full_name: "Sam Patel" },
          ],
        },
      ],
    })
    expect(getDisambiguationHints(partialMalformed, t)).toHaveLength(1)
    expect(getDisambiguationHints(partialMalformed, t)[0].label).toBe(
      "Alex → Alex Chen"
    )
    const seedHints = getDisambiguationHints(
      partialMalformed.seedMemories?.[0] ?? {},
      t
    )
    expect(seedHints).toHaveLength(1)
    expect(seedHints[0].label).toBe("Sam → Sam Patel")

    // Raw unvalidated runtime payloads (e.g. JSON.parse in RecalledMemories)
    // with non-string fields must not throw and should skip malformed entries.
    const rawHints = getDisambiguationHints(
      {
        disambiguated_names: [
          { mention: 123, resolved_full_name: null },
          { mention: "Alex", resolved_full_name: { bad: true } },
          { mention: "Jordan", resolved_full_name: "Jordan Lee" },
        ] as unknown as Array<{ mention: string; resolved_full_name: string }>,
      },
      t
    )
    expect(rawHints).toHaveLength(1)
    expect(rawHints[0].label).toBe("Jordan → Jordan Lee")

    const rawAnchorBadge = getProvenanceBadge(
      {
        matchKind: "temporal_anchor",
        bridgeTerm: 42 as unknown as string,
      },
      t
    )
    expect(rawAnchorBadge?.label).toBe("Timeline anchor")
  })

  it("formats taxonomic_match, canonical_gloss, and date-anchored temporal_anchor badges", () => {
    const taxFull = getProvenanceBadge(
      { matchKind: "taxonomic_match", bridgeTerm: "French wine region" },
      t
    )
    expect(taxFull?.kind).toBe("taxonomic_match")
    expect(taxFull?.label).toBe("Category · French wine region")
    expect(taxFull?.tooltip).toContain("French wine region")

    const taxCompact = getProvenanceBadge(
      { matchKind: "taxonomic_match", bridgeTerm: "French wine region" },
      t,
      { compact: true }
    )
    expect(taxCompact?.label).toBe("Category match")
    expect(taxCompact?.tooltip).toContain("French wine region")

    const glossFull = getProvenanceBadge(
      { matchKind: "canonical_gloss", bridgeTerm: "copper" },
      t
    )
    expect(glossFull?.kind).toBe("canonical_gloss")
    expect(glossFull?.label).toBe("Alternate form · copper")
    expect(glossFull?.tooltip).toContain("copper")

    const glossCompact = getProvenanceBadge(
      { matchKind: "canonical_gloss", bridgeTerm: "copper" },
      t,
      { compact: true }
    )
    expect(glossCompact?.label).toBe("Alternate form")

    const dateAnchorFull = getProvenanceBadge(
      { matchKind: "temporal_anchor", linkedDate: "2026-05-14" },
      t
    )
    expect(dateAnchorFull?.kind).toBe("temporal_anchor")
    expect(dateAnchorFull?.label).toBe("Timeline anchor · 2026-05-14")
    expect(dateAnchorFull?.tooltip).toContain("2026-05-14")

    const dateAnchorCompact = getProvenanceBadge(
      { matchKind: "temporal_anchor", linkedDate: "2026-05-14" },
      t,
      { compact: true }
    )
    expect(dateAnchorCompact?.label).toBe("Timeline anchor")
    expect(dateAnchorCompact?.tooltip).toContain("2026-05-14")

    const parsed = MemorySchema.parse({
      id: "tax-gloss-pair",
      timestamp: "2026-05-10T10:00:00Z",
      matchKind: "taxonomic_match",
      bridgeTerm: "wine region",
      seedMemories: [
        {
          pairID: "seed-gloss",
          matchKind: "canonical_gloss",
          bridgeTerm: "copper",
        },
      ],
    })
    expect(parsed.matchKind).toBe("taxonomic_match")
    expect(parsed.seedMemories?.[0].matchKind).toBe("canonical_gloss")
  })
})
