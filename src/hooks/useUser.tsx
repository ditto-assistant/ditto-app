import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  updateUserPreferences,
  UserPreferencesUpdate,
} from "@/api/userPreferences"
import { UserSchema } from "@/api/userSchema"
import type { User } from "@/api/userSchema"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { ErrorPaymentRequired } from "@/types/errors"
import { useAuth } from "./useAuth"

/**
 * Hook to fetch user profile data
 */
export function useUser() {
  return useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    staleTime: 30 * 1000, // 30 seconds - balance changes with every message
    refetchOnWindowFocus: true,
  })
}

/**
 * Hook for updating user preferences
 * @returns Mutation object for updating user preferences
 */
export function useUserPreferences() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<User, Error, UserPreferencesUpdate>(() => ({
    mutationFn: updateUserPreferences,
    onSuccess: (updatedUser) => {
      toast.success("Preferences updated successfully")
      // Directly update user data in cache instead of invalidating
      queryClient.setQueryData(["user", user()?.uid], updatedUser)
    },
    onError: (error) => {
      if (error.message === ErrorPaymentRequired.message) {
        toast.error("Please add more tokens to your account")
        return
      }

      // Generic error handling
      toast.error(error.message || "An unknown error occurred")
    },
  }))
}
