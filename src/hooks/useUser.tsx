import {
  keepPreviousData,
  useMutation,
  useQueryClient,
} from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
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
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { userAvatarSrc } from "@/lib/userAvatar"
import { isPaymentRequiredError } from "@/types/errors"
import { useAuth } from "@/hooks/useAuth"
import { createMemo } from "solid-js"

export const USER_QUERY_BASE_KEY = "user"
export const USER_PROFILE_STALE_TIME_MS = 30 * 1000
export const userQueryKey = (userId: string | undefined) =>
  [USER_QUERY_BASE_KEY, userId] as const

/**
 * Hook to fetch user profile data
 */
export function useUser() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: USER_QUERY_BASE_KEY,
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    transform: normalizeUserHandle,
    staleTime: USER_PROFILE_STALE_TIME_MS, // Balance changes with every message.
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  })

  // User data is consumed by always-mounted shell chrome (composer, theme,
  // model preferences, avatars). Solid Query's suspense-backed `data` getter
  // can register a background refetch with the app-wide boundary even when a
  // cached value exists, which remounts the shell and drops focus/scroll.
  // Preserve the complete query result API, but serve `data` synchronously
  // from the auth-scoped cache. `dataUpdatedAt` keeps cache reads reactive.
  return new Proxy(query, {
    get(target, property, receiver) {
      if (property === "data") {
        void target.dataUpdatedAt
        return queryClient.getQueryData<User>(userQueryKey(user()?.uid))
      }
      return Reflect.get(target, property, receiver)
    },
  })
}

// Always-mounted chat chrome must not read the Solid Query resource's `.data`:
// a profile reset can otherwise register the app-root Suspense boundary. Keep
// this projection at the query owner and read the scoped TanStack cache instead.
export function useUserAvatarSource() {
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const userQuery = useUser()
  return createMemo(() => {
    const uid = authUser()?.uid
    void userQuery.dataUpdatedAt
    if (!uid) return userAvatarSrc(authUser()?.photoURL)
    return userAvatarSrc(
      queryClient.getQueryData<User>(userQueryKey(uid))?.avatarURL,
      authUser()?.photoURL
    )
  })
}

/**
 * Hook for updating user preferences
 * @returns Mutation object for updating user preferences
 */
export function useUserPreferences() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<User, Error, UserPreferencesUpdate>(() => ({
    mutationFn: (preferences) => updateUserPreferences(preferences),
    onSuccess: (updatedUser, patch) => {
      toast.success(t(msg("Preferences updated successfully")))
      queryClient.setQueryData<User>(userQueryKey(user()?.uid), (current) => {
        // An Enter-only save can finish after a newer appearance change.
        if (
          current &&
          patch.enterKeyBehavior !== undefined &&
          Object.keys(patch).length === 1
        ) {
          return {
            ...current,
            preferences: {
              ...current.preferences,
              enterKeyBehavior: updatedUser.preferences.enterKeyBehavior,
            },
          }
        }
        return normalizeUserHandle(updatedUser)
      })
    },
    onError: (error) => {
      if (isPaymentRequiredError(error)) {
        toast.error(t(msg("Please add funds to your account balance")))
        return
      }

      // Generic error handling
      toast.error(error.message || t(msg("An unknown error occurred")))
    },
  }))
}

/**
 * Turns on Ditto-billed fallback for the person's own API keys (all keys, the
 * stored or default monthly limit). Call it only from the person's explicit
 * tap: it lets Ditto spend their credits when a key fails.
 */
export function useEnableDittoFallback() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<User, Error, void>(() => ({
    mutationFn: () =>
      updateUserPreferences({ byokFallback: { enabled: true } }),
    onSuccess: (updatedUser) => {
      toast.success(t(msg("Ditto Fallback is on")))
      queryClient.setQueryData(
        ["user", user()?.uid],
        normalizeUserHandle(updatedUser)
      )
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't turn on Ditto Fallback")),
        where: "Chat › failed message",
      })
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
