import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createContext, JSX, useContext } from "solid-js"
import { User } from "@/api/getUser"
import {
  UserPreferencesUpdate,
  updateUserPreferences,
} from "@/api/userPreferences"
import { DEFAULT_PREFERENCES, MEMORY_CONFIG } from "@/constants"
import { ModelPreferences } from "@/types/llm"
import { useAuth } from "./useAuth"
import { useUser } from "./useUser"

const ModelPreferencesContext = createContext<
  ReturnType<typeof useModels> | undefined
>(undefined)

export function useModelPreferences() {
  const context = useContext(ModelPreferencesContext)
  if (context === undefined) {
    throw new Error(
      "useModelPreferences must be used within a ModelPreferencesProvider"
    )
  }
  return context
}

export function ModelPreferencesProvider(props: { children: JSX.Element }) {
  const value = useModels()
  return (
    <ModelPreferencesContext.Provider value={value}>
      {props.children}
    </ModelPreferencesContext.Provider>
  )
}

function useModels() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Get user profile from API which includes preferences
  // Don't destructure - maintain SolidJS store reactivity
  const userQuery = useUser()

  // Build model preferences from user profile data
  // NOTE: Do NOT include userQuery.data in the queryKey - it causes race conditions
  // with optimistic updates (changing user data changes the key, losing optimistic state)
  const preferences = useQuery(() => ({
    queryKey: ["modelPreferences", user()?.uid],
    queryFn: () => {
      // Return default preferences if no user
      if (!user()?.uid) return DEFAULT_PREFERENCES

      // Start with defaults
      let modelPreferences = { ...DEFAULT_PREFERENCES }

      // Add API preferences if available
      if (userQuery.data?.preferences) {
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
    },
    // Wait for userQuery to complete before running this query
    // Otherwise we read stale/undefined userQuery.data and return defaults
    enabled: !!user() && !userQuery.isLoading,
    placeholderData: (prev) => prev as ModelPreferences | undefined,
  }))

  // Update preferences mutation with optimistic updates
  const mutation = useMutation(() => ({
    mutationFn: async (newPreferences: Partial<ModelPreferences>) => {
      if (!user()?.uid) throw new Error("No user")

      // Get current preferences
      const currentPrefs = preferences.data || DEFAULT_PREFERENCES

      // Merge with new preferences (only for local state)
      const updatedPreferences = {
        ...currentPrefs,
        ...newPreferences,
        memory: {
          ...currentPrefs.memory,
          ...(newPreferences.memory || {}),
        },
      }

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

      return { updatedPreferences, updatedUser }
    },
    onMutate: async (newPreferences) => {
      // Cancel any outgoing refetches
      await queryClient.cancelQueries({
        queryKey: ["modelPreferences", user()?.uid],
      })

      // Snapshot current preferences for rollback
      const previousPreferences = preferences.data

      // Optimistically update the preferences cache
      queryClient.setQueryData(
        ["modelPreferences", user()?.uid],
        (old: ModelPreferences | undefined) => ({
          ...(old || DEFAULT_PREFERENCES),
          ...newPreferences,
        })
      )

      return { previousPreferences }
    },
    onSuccess: (data) => {
      // Update both caches to ensure consistency
      if (data.updatedUser) {
        queryClient.setQueryData(["user", user()?.uid], data.updatedUser)
      }
      // Explicitly set the final preferences to avoid any race conditions
      queryClient.setQueryData(
        ["modelPreferences", user()?.uid],
        data.updatedPreferences
      )
    },
    onError: (error, _newPreferences, context) => {
      // Rollback to previous preferences on error
      if (context?.previousPreferences) {
        queryClient.setQueryData(
          ["modelPreferences", user()?.uid],
          context.previousPreferences
        )
      }
      console.error("Preference update error:", error)
    },
  }))

  // Return accessors for reactive values to maintain SolidJS reactivity
  return {
    get preferences() {
      return preferences.data
    },
    updatePreferences: mutation.mutate,
    get isLoading() {
      return userQuery.isLoading || preferences.isLoading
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
