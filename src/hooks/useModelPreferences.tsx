import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { User } from "@/api/getUser"
import {
  UserPreferencesUpdate,
  updateUserPreferences,
} from "@/api/userPreferences"
import { DEFAULT_PREFERENCES, MEMORY_CONFIG } from "@/constants"
import { ModelPreferences } from "@/types/llm"
import { useAuth } from "./useAuth"
import { useUser } from "./useUser"

/**
 * Hook for accessing and updating model preferences.
 *
 * This hook derives preferences from the user query using createMemo,
 * eliminating the query waterfall that existed when using a separate query
 * with `enabled: !!user() && !userQuery.isLoading`.
 */
export function useModelPreferences() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Get user profile from API which includes preferences
  // Don't destructure - maintain SolidJS store reactivity
  const userQuery = useUser()

  // Derive model preferences from user profile data using createMemo
  // This eliminates the query waterfall since we're not creating a dependent query
  const preferences = createMemo((): ModelPreferences => {
    // Return defaults if user data not loaded yet
    if (userQuery.isLoading || !userQuery.data) {
      return DEFAULT_PREFERENCES
    }

    // Start with defaults
    let modelPreferences = { ...DEFAULT_PREFERENCES }

    // Add API preferences if available
    if (userQuery.data.preferences) {
      const prefs = userQuery.data.preferences

      if (prefs.preferredModels) {
        // Update main model
        if (prefs.preferredModels.mainModel) {
          modelPreferences.mainModel = prefs.preferredModels.mainModel
        }
      }

      // Update memory preferences
      if (prefs.memory) {
        modelPreferences.memory = {
          ...modelPreferences.memory,
          ...prefs.memory,
        }

        // Validate and truncate longTermMemoryChain if it exceeds maxChainLength
        if (
          modelPreferences.memory.longTermMemoryChain &&
          modelPreferences.memory.longTermMemoryChain.length >
            MEMORY_CONFIG.longTerm.maxChainLength
        ) {
          modelPreferences.memory.longTermMemoryChain =
            modelPreferences.memory.longTermMemoryChain.slice(
              0,
              MEMORY_CONFIG.longTerm.maxChainLength
            )
        }
      }
    }

    return modelPreferences
  })

  // Update preferences mutation with optimistic updates on user cache
  const mutation = useMutation(() => ({
    mutationFn: async (newPreferences: Partial<ModelPreferences>) => {
      if (!user()?.uid) throw new Error("No user")

      // Create update for API with the new format
      const userPreferencesUpdate: UserPreferencesUpdate = {}

      // Add model updates if any
      if (newPreferences.mainModel) {
        userPreferencesUpdate.preferredModels = {
          mainModel: newPreferences.mainModel,
        }
      }

      // Add memory updates if any
      if (newPreferences.memory) {
        userPreferencesUpdate.memory = newPreferences.memory
      }

      // Update backend if there's anything to update
      let updatedUser: User | null = null
      if (Object.keys(userPreferencesUpdate).length > 0) {
        const result = await updateUserPreferences(
          user()!.uid,
          userPreferencesUpdate
        )
        if (result instanceof Error) {
          throw result
        }
        updatedUser = result
      }

      return { updatedUser }
    },
    onMutate: async (newPreferences) => {
      // Cancel any outgoing refetches on user query
      await queryClient.cancelQueries({
        queryKey: ["user", user()?.uid],
      })

      // Snapshot current user for rollback
      const previousUser = queryClient.getQueryData(["user", user()?.uid])

      // Optimistically update the user cache with new preferences
      queryClient.setQueryData(
        ["user", user()?.uid],
        (old: User | undefined) => {
          if (!old) return old
          return {
            ...old,
            preferences: {
              ...old.preferences,
              preferredModels: newPreferences.mainModel
                ? { mainModel: newPreferences.mainModel }
                : old.preferences?.preferredModels,
              memory: newPreferences.memory
                ? { ...old.preferences?.memory, ...newPreferences.memory }
                : old.preferences?.memory,
            },
          }
        }
      )

      return { previousUser }
    },
    onSuccess: (data) => {
      // Update user cache with server response
      if (data.updatedUser) {
        queryClient.setQueryData(["user", user()?.uid], data.updatedUser)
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
    updatePreferences: mutation.mutate,
    get isLoading() {
      return userQuery.isLoading // Only depends on userQuery now
    },
    get isPending() {
      return mutation.isPending
    },
    get pendingModel() {
      // Return the model being changed to (for optimistic UI indicators)
      return mutation.variables?.mainModel
    },
  }
}
