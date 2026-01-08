import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createContext, useContext } from "solid-js"
import { toast } from "sonner-solid"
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

export function ModelPreferencesProvider(props: {
  children: import("solid-js").JSX.Element
}) {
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
  const preferences = useQuery(() => ({
    queryKey: ["modelPreferences", user()?.uid, userQuery.data],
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

      console.log("Built preferences from user profile:", modelPreferences)
      return modelPreferences
    },
    enabled: !!user(),
    placeholderData: (prev) => prev as ModelPreferences | undefined,
  }))

  // Update preferences mutation
  const mutation = useMutation(() => ({
    mutationFn: async (newPreferences: Partial<ModelPreferences>) => {
      if (!user()?.uid) throw new Error("No user")

      // For debugging
      console.log("Updating preferences:", newPreferences)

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

      // For debugging
      console.log("Merged preferences:", updatedPreferences)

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

      console.log("API update payload:", userPreferencesUpdate)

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
        console.log("Updated user from API:", updatedUser)
      }

      return { updatedPreferences, updatedUser }
    },
    onSuccess: (data) => {
      // Update user data directly if we got it from the API
      if (data.updatedUser) {
        console.log("Updating user cache with:", data.updatedUser)
        queryClient.setQueryData(["user", user()?.uid], data.updatedUser)
      }
    },
    onError: (error) => {
      console.error("Preference update error:", error)
      if (error instanceof Error) {
        toast.error(`Failed to update preferences: ${error.message}`)
      } else {
        toast.error("Failed to update preferences")
      }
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
  }
}
