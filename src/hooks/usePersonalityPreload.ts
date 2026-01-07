import { createEffect } from "solid-js"
import { routes } from "@/firebaseConfig"
import { auth } from "@/lib/firebase"
import { PersonalityStorage } from "@/lib/personalityStorage"

/**
 * Hook to preload personality assessments on app startup
 * Uses localStorage first, only fetches from API if cache is stale or missing
 * @param getUserId - Function that returns the current user ID (for reactivity)
 */
export function usePersonalityPreload(getUserId: () => string | undefined) {
  const preloadAssessments = async () => {
    const userId = getUserId()
    if (!userId) return

    try {
      // Check if we have fresh cached data
      if (PersonalityStorage.isCacheFresh(userId)) {
        return
      }

      // Only fetch from API if cache is stale or missing
      console.log("🧠 Preloading personality assessments from API")
      const user = auth.currentUser
      if (!user) return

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

      if (response.ok) {
        const data = await response.json()
        PersonalityStorage.set(userId, data.assessments || [])
        console.log(
          `🧠 Preloaded ${data.assessments?.length || 0} personality assessments`
        )
      } else {
        console.warn(
          "🧠 Failed to preload personality assessments:",
          response.status
        )
      }
    } catch (error) {
      console.error("🧠 Error preloading personality assessments:", error)
    }
  }

  // SolidJS: createEffect auto-tracks reactive dependencies
  createEffect(() => {
    // Access getUserId() inside effect for reactivity
    const userId = getUserId()
    if (userId) {
      preloadAssessments()
    }
  })

  return {
    preloadAssessments,
  }
}
