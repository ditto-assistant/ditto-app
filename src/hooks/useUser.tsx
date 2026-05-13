import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { User, UserSchema } from "@/api/getUser"
import {
  checkUsernameAvailability,
  setDittoUsername,
  type UsernameAvailable,
  type UsernameResponse,
} from "@/api/username"
import {
  updateUserPreferences,
  UserPreferencesUpdate,
} from "@/api/userPreferences"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { isPaymentRequiredError } from "@/types/errors"
import { useAuth } from "@/hooks/useAuth"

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
      if (isPaymentRequiredError(error)) {
        toast.error("Please add more tokens to your account")
        return
      }

      // Generic error handling
      toast.error(error.message || "An unknown error occurred")
    },
  }))
}

export function useSetDittoUsername() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<UsernameResponse, Error, string>(() => ({
    mutationFn: setDittoUsername,
    onSuccess: (response) => {
      const userId = user()?.uid
      if (userId) {
        queryClient.setQueryData<User>(["user", userId], (current) =>
          current ? { ...current, username: response.username } : current
        )
      }
      queryClient.invalidateQueries({ queryKey: ["user"] })
    },
  }))
}

export function useUsernameAvailability() {
  return useMutation<UsernameAvailable, Error, string>(() => ({
    mutationFn: checkUsernameAvailability,
  }))
}
