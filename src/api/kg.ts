import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { formatTimestamp } from "@/lib/time"
import {
  Result,
  Subject,
  SubjectSchema,
  SubjectSearchResult,
  SubjectSearchResultSchema,
} from "@/types/common"

const COMPREHENSIVE_PAIR_DETAILS_MAX_IDS_PER_REQUEST = 50

// --- Subject knowledge graph (nodes + edges) for the Memories "Map" view ---
export const GraphNodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional().default(""),
  pairCount: z.number().default(0),
  isKey: z.boolean().default(false),
  // source -> linked-pair count (provenance mix); absent when empty
  sourceMix: z.record(z.string(), z.number()).optional(),
  // True while the subject's edges are still being built — it renders with no
  // (or stale) connections until the next graph build lands.
  pending: z.boolean().optional(),
  // Whole-graph community id from the backend's persisted Louvain clustering,
  // used to colour/group nodes into named topic regions. Absent until the
  // subject has been clustered (the UI falls back to client-side clustering).
  clusterId: z.number().optional(),
})
export type GraphNode = z.infer<typeof GraphNodeSchema>

export const GraphEdgeSchema = z.object({
  src: z.string(),
  dst: z.string(),
  type: z.enum(["cooccur", "semantic"]).catch("cooccur"),
  weight: z.number().default(0),
  pairCount: z.number().optional(),
})
export type GraphEdge = z.infer<typeof GraphEdgeSchema>

// One whole-graph community in the cluster-view legend. `label` is the backend's
// LLM-generated topic name (falls back to a representative subject when unset).
export const ClusterInfoSchema = z.object({
  id: z.number(),
  label: z.string().default(""),
  size: z.number().default(0),
  fingerprint: z.string().optional(),
  // Internal-cohesion score in [0,1] from the backend honesty gate. Loose /
  // emerging clusters (low coherence) render tentatively on the map. Defaults to 1
  // so older backends that omit it keep full-strength rendering.
  coherence: z.number().default(1),
})
export type ClusterInfo = z.infer<typeof ClusterInfoSchema>

// An aggregated link between two communities (the zoomed-out super-graph).
export const ClusterEdgeSchema = z.object({
  src: z.number(),
  dst: z.number(),
  weight: z.number().default(0),
})
export type ClusterEdge = z.infer<typeof ClusterEdgeSchema>

const KGGraphResponseSchema = z.object({
  nodes: z.array(GraphNodeSchema).default([]),
  edges: z.array(GraphEdgeSchema).default([]),
  // Persisted whole-graph community structure, restricted to the clusters present
  // among the returned nodes so the legend stays coherent with what's on screen.
  // Both omitted when no clustering exists yet.
  clusters: z.array(ClusterInfoSchema).optional(),
  clusterEdges: z.array(ClusterEdgeSchema).optional(),
  hasMoreSubjects: z.boolean().optional(),
})
export type KGGraph = z.infer<typeof KGGraphResponseSchema>

export const KGGraphOverviewSchema = z.object({
  nodes: z.array(GraphNodeSchema).default([]),
  edges: z.array(GraphEdgeSchema).default([]),
  clusters: z
    .array(ClusterInfoSchema.extend({ fingerprint: z.string() }))
    .default([]),
  clusterEdges: z.array(ClusterEdgeSchema).default([]),
  hasMoreClusters: z.boolean().default(false),
  // Subjects in no persisted cluster. The overview lists clusters only, so the
  // UI offers these as one more entry (DITTO-2013). Absent on older backends.
  unclusteredSubjects: z.number().default(0),
})
export type KGGraphOverview = z.infer<typeof KGGraphOverviewSchema>

function graphParams(kg?: string): URLSearchParams {
  const params = new URLSearchParams()
  if (kg && kg !== "main") params.set("kg", kg)
  return params
}

export function getKGGraphOverview(
  kg?: string,
  cache?: RequestCache
): Promise<Result<KGGraphOverview>> {
  return fetchDittoAPI(
    (userId) => {
      const params = graphParams(kg)
      params.set("mode", "overview")
      // Older backends may ignore the mode and return a legacy subject graph.
      params.set("limit", "80")
      params.set("maxEdges", "300")
      return `/api/v4/users/${userId}/kg/graph?${params}`
    },
    KGGraphOverviewSchema,
    { cache }
  )
}

export function getKGGraphCluster(
  kg: string,
  clusterId: number,
  fingerprint: string
): Promise<Result<KGGraph>> {
  return fetchDittoAPI((userId) => {
    const params = graphParams(kg)
    params.set("mode", "cluster")
    params.set("clusterId", String(clusterId))
    params.set("fingerprint", fingerprint)
    params.set("limit", "60")
    params.set("maxEdges", "300")
    return `/api/v4/users/${userId}/kg/graph?${params}`
  }, KGGraphResponseSchema)
}

// The strongest subjects outside every persisted cluster (at most 60).
export function getKGGraphUnclustered(kg: string): Promise<Result<KGGraph>> {
  return fetchDittoAPI((userId) => {
    const params = graphParams(kg)
    params.set("mode", "unclustered")
    return `/api/v4/users/${userId}/kg/graph?${params}`
  }, KGGraphResponseSchema)
}

/**
 * Fetch the subject<->subject knowledge graph: top subjects as nodes (with a
 * per-source provenance mix) and the subject edges among them. Powers the
 * interactive Memories "Map".
 */
export function getKGGraph({
  limit = 60,
  minWeight = 0.15,
  maxEdges = 600,
  edgeType,
  kg,
  reader,
}: {
  limit?: number
  minWeight?: number
  maxEdges?: number
  edgeType?: "cooccur" | "semantic"
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
  reader?: { uid: string; signal: AbortSignal }
} = {}): Promise<Result<KGGraph>> {
  return fetchDittoAPI(
    (userId) => {
      const params = new URLSearchParams({
        limit: String(limit),
        minWeight: String(minWeight),
        maxEdges: String(maxEdges),
      })
      if (edgeType) params.set("edgeType", edgeType)
      if (kg && kg !== "main") params.set("kg", kg)
      return `/api/v4/users/${userId}/kg/graph?${params}`
    },
    KGGraphResponseSchema,
    reader
      ? { cache: "no-store", expectedUserID: reader.uid, signal: reader.signal }
      : undefined
  )
}

// --- Atlas ingestion status (chat -> memory -> subject -> edge pipeline) ---
export const PendingSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.string().optional(),
  createdAt: z.string(),
})
export type PendingSubject = z.infer<typeof PendingSubjectSchema>

export const AtlasStatusSchema = z.object({
  // ISO timestamp of the last completed graph build; null when never built.
  lastBuiltAt: z.string().nullable().default(null),
  // The rendered atlas is behind the latest memories (pending subjects exist or
  // the graph has never been built).
  graphStale: z.boolean().default(false),
  // Authoritative number of subjects awaiting edge ingestion.
  pendingCount: z.number().default(0),
  // Newest-first sample (capped server-side) of the pending subjects.
  pendingSubjects: z.array(PendingSubjectSchema).default([]),
  totalSubjects: z.number().default(0),
  edgeCount: z.number().default(0),
})
export type AtlasStatus = z.infer<typeof AtlasStatusSchema>

/**
 * Fetch the ingestion status of the user's subject graph: how many subjects are
 * still pending edge-building, when the graph was last built, and a sample of
 * the pending subjects. Polled while pending to drive the pipeline indicator and
 * to know when to refetch the atlas with newly-built edges.
 */
export function getAtlasStatus(kg?: string): Promise<Result<AtlasStatus>> {
  return fetchDittoAPI((userId) => {
    const base = `/api/v4/users/${userId}/kg/atlas/status`
    // Scope to the selected KG (a dedicated/app graph); omitted/"main" -> main.
    return kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
  }, AtlasStatusSchema)
}

const GetTopSubjectsResponseSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    limit: z.number(),
    offset: z.number(),
    totalCount: z.number().optional(),
  }),
})

export function searchSubjects({
  query,
  topK = 5,
  minSimilarity = 0.1,
  kg,
}: {
  query: string
  topK?: number
  minSimilarity?: number
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
}): Promise<Result<SubjectSearchResult>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({
      query,
      topK: String(topK),
      minSimilarity: String(minSimilarity),
    })
    if (kg && kg !== "main") params.set("kg", kg)
    return `/api/v4/users/${userId}/kg/subjects/search?${params}`
  }, SubjectSearchResultSchema)
}

export function getTopSubjects({
  limit = 15,
  offset = 0,
  kg,
  includeHidden = false,
}: {
  limit?: number
  offset?: number
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
  // Also return subjects the viewer hid (locked ones still need an unlock).
  includeHidden?: boolean
} = {}) {
  return fetchDittoAPIOrThrow((userId) => {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    })
    if (kg && kg !== "main") params.set("kg", kg)
    if (includeHidden) params.set("includeHidden", "true")
    return `/api/v4/users/${userId}/kg/subjects/top?${params}`
  }, GetTopSubjectsResponseSchema)
}

/**
 * Fetch a single subject by ID.
 * Used by `ditto://subject/{id}` markdown links to resolve subject metadata.
 */
export function getSubjectById({
  subjectId,
  kg,
}: {
  subjectId: string
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
}): Promise<Result<Subject>> {
  return fetchDittoAPI((userId) => {
    const base = `/api/v4/users/${userId}/kg/subjects/${subjectId}`
    return kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
  }, SubjectSchema)
}

interface PatchSubjectRequest {
  subjectText?: string
  description?: string
}

const PatchSubjectResponseSchema = z.object({
  success: z.boolean(),
  subject: SubjectSchema,
  message: z.string(),
})

export type PatchSubjectResponse = z.infer<typeof PatchSubjectResponseSchema>

/**
 * Patch a subject's text and/or description.
 * At least one field must be provided.
 */
export function patchSubject({
  subjectId,
  updates,
  kg,
}: {
  subjectId: string
  updates: PatchSubjectRequest
  // Knowledge graph alias to scope the write to. Omitted/"main" -> the user's
  // main KG. Threading this prevents a silent write to main while a dedicated /
  // app graph is selected.
  kg?: string
}): Promise<Result<PatchSubjectResponse>> {
  if (updates.subjectText === undefined && updates.description === undefined) {
    return Promise.resolve({
      err: new Error(
        "At least one field (subjectText or description) is required"
      ),
    })
  }

  return fetchDittoAPI(
    (userId) => {
      const base = `/api/v4/users/${userId}/kg/subjects/${subjectId}`
      return kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
    },
    PatchSubjectResponseSchema,
    { method: "PATCH", body: updates }
  )
}

const PairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})
export type PairSubject = z.infer<typeof PairSubjectSchema>

const ComprehensivePairDetailsItemSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    source: z.string().optional(),
    sourceContext: z.string().optional(),
    input: z.array(z.any()).optional(),
    output: z.array(z.any()).optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    subjects: z.array(PairSubjectSchema).default([]),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory Pair",
    description: data.description ?? "",
    timestampFormatted: formatTimestamp(data.timestamp),
  }))
export type ComprehensivePairDetails = z.infer<
  typeof ComprehensivePairDetailsItemSchema
>

// Backend returns { results: [...] }, transform to map keyed by firestorePairId
const ComprehensivePairDetailsResponseSchema = z
  .object({
    results: z.array(ComprehensivePairDetailsItemSchema),
  })
  .transform((data) => {
    const map: Record<string, ComprehensivePairDetails> = {}
    for (const item of data.results) {
      const key = item.firestorePairId ?? item.id
      map[key] = item
    }
    return map
  })
type ComprehensivePairDetailsResponse = Record<string, ComprehensivePairDetails>

function chunkPairIDs(pairIDs: string[], chunkSize: number): string[][] {
  const chunks: string[][] = []
  for (let i = 0; i < pairIDs.length; i += chunkSize) {
    chunks.push(pairIDs.slice(i, i + chunkSize))
  }
  return chunks
}

const SubjectPairsResponseSchema = z.object({
  pairIds: z.array(z.string()),
  subjectCount: z.number().optional(),
  totalPairs: z.number().optional(),
})

/**
 * Get all Firestore pair IDs linked to a subject.
 * Returns all memories (as pair IDs) associated with the given subject ID.
 */
export function getPairIdsBySubjectId(
  subjectId: string,
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
): Promise<Result<z.infer<typeof SubjectPairsResponseSchema>>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({ subjectIds: subjectId })
    if (kg && kg !== "main") params.set("kg", kg)
    return `/api/v4/users/${userId}/kg/subjects/pairs?${params}`
  }, SubjectPairsResponseSchema)
}

/**
 * Get comprehensive pair details using GET request for HTTP caching.
 * Pair IDs are sorted alphabetically to ensure consistent cache keys.
 *
 * @param pairIDs - Array of pair IDs to fetch details for
 * @returns Result containing pair details keyed by pair ID
 */
export async function getComprehensivePairDetails({
  pairIDs,
  kg,
}: {
  pairIDs: string[]
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
}): Promise<Result<ComprehensivePairDetailsResponse>> {
  if (pairIDs.length === 0) {
    return Promise.resolve({ ok: {} })
  }

  const sortedUniquePairIDs = [...new Set(pairIDs)].sort()
  const pairIDChunks = chunkPairIDs(
    sortedUniquePairIDs,
    COMPREHENSIVE_PAIR_DETAILS_MAX_IDS_PER_REQUEST
  )

  const results = await Promise.all(
    pairIDChunks.map((pairIDChunk) => {
      const params = new URLSearchParams({ pairIds: pairIDChunk.join(",") })
      if (kg && kg !== "main") params.set("kg", kg)
      return fetchDittoAPI(
        (userId) => `/api/v4/users/${userId}/pairs/details?${params}`,
        ComprehensivePairDetailsResponseSchema
      )
    })
  )

  const firstError = results.find((result) => result.err)
  if (firstError?.err) {
    return { err: firstError.err }
  }

  return {
    ok: results.reduce<Record<string, ComprehensivePairDetails>>(
      (merged, result) => ({
        ...merged,
        ...(result.ok ?? {}),
      }),
      {}
    ),
  }
}
