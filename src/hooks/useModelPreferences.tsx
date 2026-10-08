import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { normalizeUserHandle, type User } from "@/api/getUser"
import {
  updateUserPreferences,
  UserPreferencesUpdate,
} from "@/api/userPreferences"
import { isAutoModel } from "@/lib/autoModel"
import { DEFAULT_PREFERENCES } from "@/constants"
import { ModelPreferences } from "@/types/llm"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "./useUser"

export function mergeUserProfileUpdate(
  currentUser: User | undefined,
  nextUser: User
): User {
  const normalizedNextUser = normalizeUserHandle(nextUser)
  const currentHandle = currentUser
    ? normalizeUserHandle(currentUser).handle
    : ""

  if (normalizedNextUser.handle || !currentHandle) {
    return normalizedNextUser
  }

  return {
    ...normalizedNextUser,
    username:
      normalizedNextUser.username?.trim() ||
      currentUser?.username?.trim() ||
      currentHandle,
    handle: currentHandle,
  }
}

/**
 * Hook for accessing and updating model preferences.
 *
 * This hook derives preferences from the user query using createMemo,
 * eliminating the query waterfall that existed when using a separate query
 * with `enabled: !!user() && !userQuery.isLoading && !userQuery.isPending`.
 */
export function useModelPreferences(
  kgId?: Accessor<string | undefined>,
  autoOnly?: Accessor<boolean>
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Get user profile from API which includes preferences
  // Don't destructure - maintain SolidJS store reactivity
  const userQuery = useUser()

  // Derive model preferences from user profile data using createMemo
  // This eliminates the query waterfall since we're not creating a dependent query
  const preferences = createMemo((): ModelPreferences => {
    // Return defaults only before the first profile payload arrives. During
    // background refetches, keep deriving from cached user data so the model
    // picker and handle-gated surfaces do not briefly fall back.
    if (userQuery.isPending) return DEFAULT_PREFERENCES
    const profile = userQuery.data
    if (!profile) return DEFAULT_PREFERENCES

    // Start with defaults
    let modelPreferences = { ...DEFAULT_PREFERENCES }

    // Add API preferences if available
    if (profile.preferences) {
      const prefs = profile.preferences

      if (prefs.preferredModels) {
        // Update main model
        if (prefs.preferredModels.mainModel) {
          modelPreferences.mainModel = prefs.preferredModels.mainModel
        }
      }

      // Update reasoning effort preference
      if (prefs.reasoningEffort !== undefined) {
        modelPreferences.reasoningEffort = prefs.reasoningEffort
      }
    }

    if (autoOnly?.() && !isAutoModel(modelPreferences.mainModel)) {
      modelPreferences.mainModel =
        "ditto/auto-balanced" as ModelPreferences["mainModel"]
      modelPreferences.reasoningEffort = ""
    }
    return modelPreferences
  })

  // Update preferences mutation with optimistic updates on user cache
  const mutation = useMutation(() => ({
    mutationFn: async (
      newPreferences: Partial<ModelPreferences> & { billingKGID?: string }
    ) => {
      if (!user()?.uid) throw new Error("No user")
      const userPreferencesUpdate: UserPreferencesUpdate = {}
      if (newPreferences.mainModel) {
        userPreferencesUpdate.preferredModels = {
          mainModel: newPreferences.mainModel,
        }
      }
      if (newPreferences.reasoningEffort !== undefined) {
        userPreferencesUpdate.reasoningEffort = newPreferences.reasoningEffort
      }
      // Update backend if there's anything to update
      if (Object.keys(userPreferencesUpdate).length > 0) {
        return newPreferences.billingKGID
          ? await updateUserPreferences(
              userPreferencesUpdate,
              newPreferences.billingKGID
            )
          : await updateUserPreferences(userPreferencesUpdate)
      }
      return null
    },
    // KG selects the authorizing payer; preferences remain actor-global on the server.
    onMutate: async (newPreferences) => {
      const userId = user()?.uid

      // Cancel any outgoing refetches on user query
      await queryClient.cancelQueries({
        queryKey: ["user", userId],
      })

      // Snapshot current user for rollback
      const previousUser = queryClient.getQueryData(["user", userId])

      // Optimistically update the user cache with new preferences
      queryClient.setQueryData(["user", userId], (old: User | undefined) => {
        if (!old) return old
        return {
          ...old,
          preferences: {
            ...old.preferences,
            preferredModels: newPreferences.mainModel
              ? {
                  ...old.preferences.preferredModels,
                  mainModel: newPreferences.mainModel,
                }
              : old.preferences?.preferredModels,
            reasoningEffort:
              newPreferences.reasoningEffort !== undefined
                ? newPreferences.reasoningEffort
                : old.preferences.reasoningEffort,
          },
        }
      })

      return { previousUser }
    },
    onSuccess: (data) => {
      const userId = user()?.uid
      if (data && userId) {
        queryClient.setQueryData(
          ["user", userId],
          (current: User | undefined) => mergeUserProfileUpdate(current, data)
        )
      }
    },
    onError: (error, _newPreferences, context) => {
      // Rollback to previous user on error
      if (context?.previousUser) {
        queryClient.setQueryData(["user", user()?.uid], context.previousUser)
      }
      console.error("Preference update error:", error)
    },
    onSettled: () => {
      // Invalidate user query to ensure consistency
      queryClient.invalidateQueries({
        queryKey: ["user", user()?.uid],
      })
    },
  }))

  // Return accessors for reactive values to maintain SolidJS reactivity
  return {
    get preferences() {
      return preferences() // Call the memo accessor
    },
    updatePreferences: (newPreferences: Partial<ModelPreferences>) => {
      const billingKGID = kgId?.()
      mutation.mutate({
        ...newPreferences,
        ...(billingKGID ? { billingKGID } : {}),
      })
    },
    get isLoading() {
      return userQuery.isPending
    },
    get isError() {
      return userQuery.isError
    },
    get error() {
      return userQuery.error
    },
    refetch: userQuery.refetch,
    get isPending() {
      return mutation.isPending
    },
    get pendingModel() {
      // Return the model being changed to (for optimistic UI indicators)
      return mutation.variables?.mainModel
    },
  }
}
