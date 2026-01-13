import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { auth } from "@/lib/firebase"
import { formatPersonalitySummary } from "@/lib/personalityUtils"
import { PersonalityAssessment } from "../types/assessmentTypes"

// Query key factory for consistent cache invalidation
export const personalityKeys = {
  all: ["personality"] as const,
  assessments: (userId: string) =>
    [...personalityKeys.all, "assessments", userId] as const,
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

const PersonalityAssessmentDataSchema = z.object({
  assessment_id: z.string(),
  session_id: z.string(),
  name: z.string(),
  description: z.string(),
  completed_at: z.string().nullable(),
  results: AssessmentResultsSchema,
  answers: z.record(z.string(), z.unknown()),
  questions_answered: z.number(),
  started_at: z.number(),
  completed: z.boolean(),
})

const PersonalityAssessmentAPISchema = z.object({
  assessmentId: z.string(),
  sessionId: z.string(),
  data: PersonalityAssessmentDataSchema,
  updatedAt: z.string().optional(),
})

const PersonalityAssessmentsResponseSchema = z.object({
  results: z.array(PersonalityAssessmentAPISchema),
})

async function fetchAssessmentsFromAPI(
  userId: string
): Promise<PersonalityAssessment[]> {
  const user = auth.currentUser
  if (!user) {
    throw new Error("User not authenticated")
  }

  const token = await user.getIdToken()

  const response = await fetch(routes.personalityAssessments(userId), {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new Error(
      errorData.error || `HTTP ${response.status}: ${response.statusText}`
    )
  }

  const rawData: unknown = await response.json()
  const validated = PersonalityAssessmentsResponseSchema.safeParse(rawData)
  if (!validated.success) {
    console.error("Personality assessments validation error:", validated.error)
    throw new Error("Invalid response format from server")
  }

  return validated.data.results.map((r) => r.data)
}

/**
 * Hook to fetch and manage personality assessments using Solid Query
 * Data is automatically cached in IndexedDB for 24 hours via persist client
 */
export function usePersonalityAssessments(userId: () => string | undefined) {
  const queryClient = useQueryClient()

  const query = createQuery(() => ({
    queryKey: personalityKeys.assessments(userId() ?? ""),
    queryFn: () => fetchAssessmentsFromAPI(userId()!),
    enabled: !!userId(),
    staleTime: TWENTY_FOUR_HOURS,
    gcTime: TWENTY_FOUR_HOURS,
  }))

  // Memoized personality summary for AI context
  const personalitySummary = createMemo(() => {
    const data = query.data
    if (!data || data.length === 0) return ""
    return formatPersonalitySummary(data)
  })

  // Force refetch from API
  const refetch = () => {
    return queryClient.invalidateQueries({
      queryKey: personalityKeys.assessments(userId() ?? ""),
    })
  }

  // Update assessments in cache (for sync completion)
  const updateAssessments = (newAssessments: PersonalityAssessment[]) => {
    const uid = userId()
    if (uid) {
      queryClient.setQueryData(personalityKeys.assessments(uid), newAssessments)
    }
  }

  return {
    // Use getter to preserve reactivity
    get assessments() {
      return query.data ?? []
    },
    get loading() {
      return query.isLoading
    },
    get error() {
      return query.error?.message ?? null
    },
    get personalitySummary() {
      return personalitySummary()
    },
    refetch,
    updateAssessments,
  }
}
