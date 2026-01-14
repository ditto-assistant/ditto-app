import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { getUser, User } from "@/api/getUser"
import {
  UserPreferencesUpdate,
  updateUserPreferences,
} from "@/api/userPreferences"
import { ErrorPaymentRequired } from "@/types/errors"
import { useAuth } from "./useAuth"

/**
 * Hook to fetch user profile data
 */
export function useUser() {
  const { user: authUser } = useAuth()

  return useQuery<User, Error>(() => ({
    queryKey: ["user", authUser()?.uid],
    queryFn: async () => {
      const result = await getUser()
      if (result.err) {
        throw new Error(result.err)
      }
      if (!result.ok) {
        throw new Error("No data returned")
      }
      return result.ok
    },
    enabled: !!authUser()?.uid,
    staleTime: 10 * 60 * 1000, // 10 minutes - user profile data doesn't change frequently
  }))
}

/**
 * Hook for updating user preferences
 * @returns Mutation object for updating user preferences
 */
export function useUserPreferences() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<User, Error, UserPreferencesUpdate>(() => ({
    mutationFn: async (preferences: UserPreferencesUpdate) => {
      if (!user()?.uid) throw new Error("User not authenticated")

      const result = await updateUserPreferences(user()!.uid, preferences)

      // Check if result is an Error and throw it to trigger onError
      if (result instanceof Error) {
        throw result
      }

      return result
    },
    onSuccess: (updatedUser) => {
      toast.success("Preferences updated successfully")
      // Directly update user data in cache instead of invalidating
      queryClient.setQueryData(["user", user()?.uid], updatedUser)
    },
    onError: (error) => {
      // Special handling for payment errors
      if (error === ErrorPaymentRequired) {
        toast.error("Please add more tokens to your account")
        return
      }

      // Generic error handling
      toast.error(error.message || "An unknown error occurred")
    },
  }))
}
