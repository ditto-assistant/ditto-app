import { z } from "zod"

// Discriminated union for proper TypeScript narrowing
export type Result<T> = { ok: T; err?: never } | { ok?: never; err: string }

export type FetchHook<T> = Result<T> & {
  loading: boolean
  refetch: () => void
}

// Add UpdateServiceState to common types
export interface UpdateServiceState {
  status:
    | "idle"
    | "update-available"
    | "update-ready"
    | "update-error"
    | "outdated"
  updateVersion?: string
  currentVersion: string
  lastCheckedVersion?: string
  needsRefresh: boolean
  justUpdated: boolean
}

// Add WhatsNew related types
export interface WhatsNewFeature {
  type: "new" | "improved" | "fixed"
  title: string
  description: string
}

export interface WhatsNewSection {
  title: string
  features: WhatsNewFeature[]
}

// Add window interfaces
declare global {
  interface Window {
    __updateSW?: (reloadPage?: boolean) => void
    lazyLoadErrorHandler?: (error: Error) => boolean
  }
}

export const SubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().nullable().optional(),
  isKeySubject: z.boolean().optional(),
  similarity: z.number().optional(),
  pairCount: z.number().optional(),
})

export type Subject = z.infer<typeof SubjectSchema>

export const SubjectSearchResultSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    query: z.string(),
    topK: z.number(),
    minSimilarity: z.number(),
  }),
})

export type SubjectSearchResult = z.infer<typeof SubjectSearchResultSchema>

export const PairSchema = z.object({
  id: z.string(),
  firestorePairId: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  prompt: z.string().optional(),
  response: z.string().optional(),
  similarity: z.number().optional(),
  score: z.number().optional(),
  vectorDistance: z.number().optional(),
  depth: z.number().optional(),
  timestamp: z.coerce.date().optional(),
  timestampFormatted: z.string().optional(),
})

export type Pair = z.infer<typeof PairSchema>

export const PairSearchResultSchema = z.object({
  results: z.array(PairSchema),
  metadata: z.object({
    query: z.string(),
    subjectId: z.string().optional(),
    subjectText: z.string().optional(),
    topK: z.number(),
  }),
})

export type PairSearchResult = z.infer<typeof PairSearchResultSchema>

export const PairRecentResultSchema = z.object({
  results: z.array(PairSchema),
  metadata: z.object({
    subjectId: z.string().optional(),
    limit: z.number(),
    offset: z.number(),
  }),
})

export type PairRecentResult = z.infer<typeof PairRecentResultSchema>
