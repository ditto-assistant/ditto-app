import { optimisticMutate } from "@/lib/optimisticMutate"
import { queryData } from "@/lib/queryData"
import type { User as FirebaseUser } from "firebase/auth"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { normalizeUserHandle, type User } from "@/api/getUser"
import {
  updateUserPreferences,
  UserPreferencesUpdate,
} from "@/api/userPreferences"
import { autoModelId, DEFAULT_AUTO_LEVEL, isAutoModel } from "@/lib/autoModel"
import { DEFAULT_PREFERENCES } from "@/constants"
import { ModelPreferences } from "@/types/llm"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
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
  const t = useT()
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
    const profile = userQuery.isPending ? undefined : queryData(userQuery)
    if (!profile && !autoOnly?.()) return { ...DEFAULT_PREFERENCES }

    // Start with defaults
    let modelPreferences = { ...DEFAULT_PREFERENCES }

    // Add API preferences if available
    if (profile?.preferences) {
      const prefs = profile.preferences

      if (prefs.preferredModels) {
        // Update main model when the profile carries a saved preference.
        const savedMainModel = prefs.preferredModels.mainModel?.trim()
        if (savedMainModel) {
          modelPreferences.mainModel = savedMainModel
        }
      }

      // Update reasoning effort preference
      if (prefs.reasoningEffort !== undefined) {
        modelPreferences.reasoningEffort = prefs.reasoningEffort
      }
      modelPreferences.teeOnly = prefs.teeOnly === true
    }

    if (autoOnly?.() && !isAutoModel(modelPreferences.mainModel)) {
      modelPreferences.mainModel = autoModelId(DEFAULT_AUTO_LEVEL)
      modelPreferences.reasoningEffort = ""
    }
    return modelPreferences
  })

  // Update preferences mutation with optimistic updates on user cache
  const mutation = useMutation(() => ({
    mutationFn: async (
      newPreferences: Partial<ModelPreferences> & {
        billingKGID?: string
        actor: FirebaseUser
      }
    ) => {
      const userPreferencesUpdate: UserPreferencesUpdate = {}
      if (newPreferences.mainModel) {
        userPreferencesUpdate.preferredModels = {
          mainModel: newPreferences.mainModel,
        }
      }
      if (newPreferences.reasoningEffort !== undefined) {
        userPreferencesUpdate.reasoningEffort = newPreferences.reasoningEffort
      }
      if (newPreferences.teeOnly !== undefined) {
        userPreferencesUpdate.teeOnly = newPreferences.teeOnly
      }
      // Update backend if there's anything to update
      if (Object.keys(userPreferencesUpdate).length > 0) {
        return await updateUserPreferences(
          userPreferencesUpdate,
          newPreferences.billingKGID,
          newPreferences.actor
        )
      }
      return null
    },
    // KG selects the authorizing payer; preferences remain actor-global on the server.
    onSuccess: (data, newPreferences) => {
      const userId = newPreferences.actor.uid
      if (data && userId) {
        queryClient.setQueryData(
          ["user", userId],
          (current: User | undefined) => mergeUserProfileUpdate(current, data)
        )
      }
    },
    // The optimistic choice is rolled back, so say why it did not stick.
    onError: (error, newPreferences) => {
      if (user()?.uid !== newPreferences.actor.uid) return
      notifyError(error, t, {
        operation: t(msg("Couldn't save your model settings")),
        where: "Model settings",
        id: "model-preferences",
      })
    },
    onSettled: (_data, _error, newPreferences) => {
      // Invalidate user query to ensure consistency
      queryClient.invalidateQueries({
        queryKey: ["user", newPreferences.actor.uid],
      })
    },
  }))

  // Return accessors for reactive values to maintain SolidJS reactivity
  return {
    get preferences() {
      return preferences() // Call the memo accessor
    },
    updatePreferences: (newPreferences: Partial<ModelPreferences>) => {
      const actor = user()
      if (!actor) return
      const billingKGID = kgId?.()
      const variables = {
        ...newPreferences,
        actor,
        ...(billingKGID ? { billingKGID } : {}),
      }
      void (async () => {
        const userId = actor.uid
        await queryClient.cancelQueries({ queryKey: ["user", userId] })
        await optimisticMutate(
          () => {
            const previousUser = queryClient.getQueryData<User>([
              "user",
              userId,
            ])
            queryClient.setQueryData(
              ["user", userId],
              (old: User | undefined) => {
                if (!old) return old
                return {
                  ...old,
                  preferences: {
                    ...old.preferences,
                    preferredModels: newPreferences.mainModel
                      ? {
                          ...old.preferences?.preferredModels,
                          mainModel: newPreferences.mainModel,
                        }
                      : old.preferences?.preferredModels,
                    reasoningEffort:
                      newPreferences.reasoningEffort !== undefined
                        ? newPreferences.reasoningEffort
                        : old.preferences?.reasoningEffort,
                    teeOnly:
                      newPreferences.teeOnly !== undefined
                        ? newPreferences.teeOnly
                        : old.preferences?.teeOnly,
                  },
                }
              }
            )
            return () => {
              if (previousUser)
                queryClient.setQueryData(["user", userId], previousUser)
            }
          },
          () => mutation.mutate(variables)
        )
      })().catch(() => {})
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
