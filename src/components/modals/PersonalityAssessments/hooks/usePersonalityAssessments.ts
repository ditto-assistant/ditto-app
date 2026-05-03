import { useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  PersonalityAssessment,
  PersonalityAssessmentHistoryEntry,
} from "../types/assessmentTypes"

// Query key factory for consistent cache invalidation
export const personalityKeys = {
  assessments: (userId: string) =>
    ["personality", "assessments", userId] as const,
}

// Cache configuration
const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000

// Zod schemas for personality assessment types
const BigFiveResultsSchema = z.object({
  dimension_scores: z.record(
    z.string(),
    z.object({
      name: z.string(),
      score: z.number(),
      level: z.string(),
      description: z.string().optional(),
      percentile: z.number().optional(),
    })
  ),
  summary: z.string(),
  descriptions: z.array(z.string()),
})

const MBTIResultsSchema = z.object({
  personality_type: z.string(),
  type_description: z.string(),
  dimension_details: z.record(
    z.string(),
    z.object({
      preference: z.string(),
      strength: z.number(),
    })
  ),
})

const DISCResultsSchema = z.object({
  profile_summary: z.string(),
  profile_description: z.string(),
  dimension_scores: z.record(
    z.string(),
    z.object({
      name: z.string(),
      score: z.number(),
      percentage: z.number(),
    })
  ),
  primary_style: z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
  }),
  secondary_style: z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
  }),
})

const AssessmentResultsSchema = z.union([
  BigFiveResultsSchema,
  MBTIResultsSchema,
  DISCResultsSchema,
])

const PersonalityDeltaSchema = z.object({
  summary: z.string(),
  changes: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      current: z.number(),
      previous: z.number(),
      delta: z.number(),
    })
  ),
})

const PersonalityAssessmentDataSchema = z.object({
  assessment_id: z.string(),
  session_id: z.string(),
  name: z.string(),
  description: z.string(),
  insight_summary: z.string().optional(),
  insights: z.array(z.string()).optional(),
  delta: PersonalityDeltaSchema.optional(),
  completed_at: z.string().nullable(),
  results: AssessmentResultsSchema,
  answers: z.array(
    z.object({
      id: z.number(),
      value: z.number(),
      justification: z.string(),
      question: z.string(),
    })
  ),
  questions_answered: z.number(),
  started_at: z.number(),
  completed: z.boolean(),
})

const PersonalityAssessmentAPISchema = z.object({
  assessmentId: z.string(),
  sessionId: z.string(),
  runId: z.string().optional(),
  delta: PersonalityDeltaSchema.optional(),
  data: PersonalityAssessmentDataSchema,
  updatedAt: z.string().optional(),
})

const PersonalityAssessmentsResponseSchema = z.object({
  results: z.array(PersonalityAssessmentAPISchema),
  history: z
    .array(
      z.object({
        assessmentId: z.string(),
        sessionId: z.string(),
        runId: z.string().optional(),
        runStatus: z.string().optional(),
        messageCount: z.number().optional(),
        completedAt: z.string().optional(),
        startedAt: z.string().optional(),
        updatedAt: z.string().optional(),
        delta: PersonalityDeltaSchema.optional(),
      })
    )
    .optional(),
})

type PersonalityAssessmentsResult = {
  assessments: PersonalityAssessment[]
  history: PersonalityAssessmentHistoryEntry[]
}

const normalizeAssessmentsResponse = (
  data: z.infer<typeof PersonalityAssessmentsResponseSchema>
): PersonalityAssessmentsResult => ({
  assessments: data.results.map((r) => ({
    ...r.data,
    run_id: r.runId,
    delta: r.delta ?? r.data.delta,
  })),
  history: data.history ?? [],
})

export async function fetchAssessmentsFromAPI(): Promise<PersonalityAssessmentsResult> {
  const data = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/personality/assessments`,
    PersonalityAssessmentsResponseSchema
  )
  return normalizeAssessmentsResponse(data)
}

/**
 * Hook to fetch and manage personality assessments using Solid Query
 * Data is automatically cached in IndexedDB for 24 hours via persist client
 */
export function usePersonalityAssessments() {
  const queryClient = useQueryClient()
  const { user } = useAuth()

  const query = useDittoQuery({
    queryKey: ["personality", "assessments"],
    url: (userId) => `/api/v4/users/${userId}/personality/assessments`,
    schema: PersonalityAssessmentsResponseSchema,
    transform: normalizeAssessmentsResponse,
    fallback: { assessments: [], history: [] },
    staleTime: TWENTY_FOUR_HOURS,
    gcTime: TWENTY_FOUR_HOURS,
  })

  // Force refetch from API
  const refetch = () => {
    const uid = user()?.uid
    if (!uid) return
    queryClient.invalidateQueries({
      queryKey: personalityKeys.assessments(uid),
    })
  }

  // Update assessments in cache (for sync completion)
  const updateAssessments = (newAssessments: PersonalityAssessment[]) => {
    const uid = user()?.uid
    if (!uid) return
    queryClient.setQueryData(personalityKeys.assessments(uid), {
      assessments: newAssessments,
      history: query.data?.history ?? [],
    })
  }

  return {
    // Use getter to preserve reactivity
    get assessments() {
      return query.data?.assessments ?? []
    },
    get history() {
      return query.data?.history ?? []
    },
    get loading() {
      return query.isLoading
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch,
    updateAssessments,
  }
}
