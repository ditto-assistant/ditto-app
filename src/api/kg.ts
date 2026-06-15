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

const appendAgentScopeParam = (
  params: URLSearchParams,
  agentId?: string | null
) => {
  const normalized = agentId?.trim()
  if (normalized) params.set("agentId", normalized)
}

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
})
export type KGGraph = z.infer<typeof KGGraphResponseSchema>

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
  agentId,
}: {
  limit?: number
  minWeight?: number
  maxEdges?: number
  edgeType?: "cooccur" | "semantic"
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
  agentId?: string | null
} = {}): Promise<Result<KGGraph>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({
      limit: String(limit),
      minWeight: String(minWeight),
      maxEdges: String(maxEdges),
    })
    if (edgeType) params.set("edgeType", edgeType)
    if (kg && kg !== "main") params.set("kg", kg)
    appendAgentScopeParam(params, agentId)
    return `/api/v4/users/${userId}/kg/graph?${params}`
  }, KGGraphResponseSchema)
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
export function getAtlasStatus({
  kg,
  agentId,
}: { kg?: string; agentId?: string | null } = {}): Promise<
  Result<AtlasStatus>
> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams()
    if (kg && kg !== "main") params.set("kg", kg)
    appendAgentScopeParam(params, agentId)
    const qs = params.toString()
    return `/api/v4/users/${userId}/kg/atlas/status${qs ? `?${qs}` : ""}`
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
}: {
  query: string
  topK?: number
  minSimilarity?: number
}): Promise<Result<SubjectSearchResult>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({
      query,
      topK: String(topK),
      minSimilarity: String(minSimilarity),
    })
    return `/api/v4/users/${userId}/kg/subjects/search?${params}`
  }, SubjectSearchResultSchema)
}

export function getTopSubjects({
  limit = 15,
  offset = 0,
  kg,
  agentId,
}: {
  limit?: number
  offset?: number
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  kg?: string
  agentId?: string | null
} = {}) {
  return fetchDittoAPIOrThrow((userId) => {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    })
    if (kg && kg !== "main") params.set("kg", kg)
    appendAgentScopeParam(params, agentId)
    return `/api/v4/users/${userId}/kg/subjects/top?${params}`
  }, GetTopSubjectsResponseSchema)
}

/**
 * Fetch a single subject by ID.
 * Used by `ditto://subject/{id}` markdown links to resolve subject metadata.
 */
export function getSubjectById({
  subjectId,
}: {
  subjectId: string
}): Promise<Result<Subject>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/${subjectId}`,
    SubjectSchema
  )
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
}: {
  subjectId: string
  updates: PatchSubjectRequest
}): Promise<Result<PatchSubjectResponse>> {
  if (updates.subjectText === undefined && updates.description === undefined) {
    return Promise.resolve({
      err: new Error(
        "At least one field (subjectText or description) is required"
      ),
    })
  }

  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/${subjectId}`,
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
  options: { agentId?: string | null } = {}
): Promise<Result<z.infer<typeof SubjectPairsResponseSchema>>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({ subjectIds: subjectId })
    appendAgentScopeParam(params, options.agentId)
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
}: {
  pairIDs: string[]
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
      const pairIdsParam = pairIDChunk.join(",")
      return fetchDittoAPI(
        (userId) =>
          `/api/v4/users/${userId}/pairs/details?pairIds=${pairIdsParam}`,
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
