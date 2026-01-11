import { createEffect, createSignal } from "solid-js"
import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { auth } from "@/lib/firebase"
import { PersonalityStorage } from "@/lib/personalityStorage"
import { PersonalityAssessment } from "../types/assessmentTypes"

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

// Backend returns { assessmentId, sessionId, data: {...assessment}, updatedAt }
const PersonalityAssessmentAPISchema = z.object({
  assessmentId: z.string(),
  sessionId: z.string(),
  data: PersonalityAssessmentDataSchema,
  updatedAt: z.string().optional(),
})

const PersonalityAssessmentsResponseSchema = z.object({
  results: z.array(PersonalityAssessmentAPISchema),
})

export function usePersonalityAssessments(userId: string | undefined) {
  const [assessments, setAssessments] = createSignal<PersonalityAssessment[]>(
    []
  )
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const fetchAssessmentsFromAPI = async () => {
    if (!userId) return []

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
      console.error(
        "Personality assessments validation error:",
        validated.error
      )
      throw new Error("Invalid response format from server")
    }
    // Extract the assessment data from the 'data' field of each result
    return validated.data.results.map((r) => r.data)
  }

  const fetchAssessments = async (forceRefresh = false) => {
    if (!userId) {
      setAssessments([])
      setError(null)
      return
    }

    setLoading(true)
    setError(null)

    try {
      // Try to get from localStorage first (unless force refresh)
      if (!forceRefresh) {
        const cachedAssessments = PersonalityStorage.get(userId)
        if (cachedAssessments) {
          setAssessments(cachedAssessments)
          setLoading(false)
          return
        }
      }

      // Fetch from API if no cache or force refresh
      const apiAssessments = await fetchAssessmentsFromAPI()

      // Update localStorage with fresh data
      PersonalityStorage.set(userId, apiAssessments)

      setAssessments(apiAssessments)
    } catch (err) {
      console.error("Error fetching personality assessments:", err)
      setError(
        err instanceof Error ? err.message : "Failed to fetch assessments"
      )

      // On error, try to fall back to cached data if available
      const cachedAssessments = PersonalityStorage.get(userId)
      if (cachedAssessments) {
        setAssessments(cachedAssessments)
      } else {
        setAssessments([])
      }
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    fetchAssessments()
  })

  // Method to force refresh from API
  const refetch = () => {
    return fetchAssessments(true)
  }

  // Method to update assessments (for when sync completes)
  const updateAssessments = (newAssessments: PersonalityAssessment[]) => {
    if (userId) {
      PersonalityStorage.set(userId, newAssessments)
      setAssessments(newAssessments)
    }
  }

  return {
    assessments,
    loading,
    error,
    refetch,
    updateAssessments,
  }
}
