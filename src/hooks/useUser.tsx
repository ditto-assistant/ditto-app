import {
  keepPreviousData,
  useMutation,
  useQueryClient,
} from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { normalizeUserHandle, User, UserSchema } from "@/api/getUser"
import {
  checkHandleAvailability,
  type HandleAvailable,
  type HandleResponse,
  setDittoHandle,
} from "@/api/handle"
import {
  updateUserPreferences,
  UserPreferencesUpdate,
} from "@/api/userPreferences"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { isPaymentRequiredError } from "@/types/errors"
import { useAuth } from "@/hooks/useAuth"

export const USER_QUERY_BASE_KEY = "user"
export const userQueryKey = (userId: string | undefined) =>
  [USER_QUERY_BASE_KEY, userId] as const

/**
 * Hook to fetch user profile data
 */
export function useUser() {
  return useDittoQuery({
    queryKey: USER_QUERY_BASE_KEY,
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    transform: normalizeUserHandle,
    staleTime: 30 * 1000, // 30 seconds - balance changes with every message
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  })
}

export function useStableUserData(): {
  query: ReturnType<typeof useUser>
  user: Accessor<User | undefined>
} {
  const { user: authUser } = useAuth()
  const query = useUser()
  const [stableUser, setStableUser] = createSignal<User | undefined>(undefined)
  let stableUserId: string | undefined

  createEffect(() => {
    const userId = authUser()?.uid
    if (userId === stableUserId) return
    stableUserId = userId
    setStableUser(() => undefined)
  })

  createEffect(() => {
    if (query.isLoading || query.isPending) return
    const data = query.data
    setStableUser(() => data)
  })

  return { query, user: stableUser }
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
      queryClient.setQueryData(
        ["user", user()?.uid],
        normalizeUserHandle(updatedUser)
      )
    },
    onError: (error) => {
      if (isPaymentRequiredError(error)) {
        toast.error("Please add funds to your account balance")
        return
      }

      // Generic error handling
      toast.error(error.message || "An unknown error occurred")
    },
  }))
}

export function useSetDittoHandle() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<HandleResponse, Error, string>(() => ({
    mutationFn: setDittoHandle,
    onSuccess: (response) => {
      const userId = user()?.uid
      if (userId) {
        queryClient.setQueryData<User>(["user", userId], (current) =>
          current
            ? {
                ...current,
                username: response.handle,
                handle: response.handle,
              }
            : current
        )
      }
      queryClient.invalidateQueries({ queryKey: ["user"] })
    },
  }))
}

export function useHandleAvailability() {
  return useMutation<HandleAvailable, Error, string>(() => ({
    mutationFn: checkHandleAvailability,
  }))
}
