import { createEffect, createSignal } from "solid-js"
import { routes } from "@/firebaseConfig"
import { auth } from "@/lib/firebase"
import { PersonalityStorage } from "@/lib/personalityStorage"
import { PersonalityAssessment } from "../types/assessmentTypes"

interface PersonalityAssessmentsResponse {
  assessments: PersonalityAssessment[]
  metadata: {
    user_id: string
    total_count: number
  }
}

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

    const response = await fetch(routes.personalityAssessments, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        user_id: userId,
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(
        errorData.error || `HTTP ${response.status}: ${response.statusText}`
      )
    }

    const data: PersonalityAssessmentsResponse = await response.json()
    return data.assessments || []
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
