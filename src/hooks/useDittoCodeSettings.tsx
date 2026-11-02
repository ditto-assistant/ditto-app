import { optimisticMutate } from "@/lib/optimisticMutate"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal } from "solid-js"
import type { DittoCodePreferences, User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import { userQueryKey } from "./useUser"
import { useUser } from "./useUser"

/**
 * Reads and updates the user's Ditto Code (agent execution) settings: the
 * OpenRouter model used for their Ditto Code runs and custom instructions
 * appended to the agent's system prompt.
 *
 * Settings are written wholesale (both fields every save) so the user can clear
 * their custom instructions or reset the model to the Ditto Code default ("").
 */
export function useDittoCodeSettings() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userQuery = useUser()
  const [resolvedUser, setResolvedUser] = createSignal<User>()
  let resolvedUID = user()?.uid

  createEffect(
    () => [user()?.uid, userQuery.dataUpdatedAt, userQuery.error] as const,
    () => {
      const uid = user()?.uid
      // Subscribe to successful cache replacements without reading the query
      // resource while its reset is pending.
      void userQuery.dataUpdatedAt
      if (!uid || uid !== resolvedUID) {
        resolvedUID = uid
        setResolvedUser(undefined)
      }
      if (!uid) return
      if (
        hasErrorStatus(userQuery.error, 401) ||
        hasErrorStatus(userQuery.error, 403)
      ) {
        setResolvedUser(undefined)
        return
      }
      const cached = queryClient.getQueryData<User>(userQueryKey(uid))
      if (cached !== undefined) setResolvedUser(cached)
    }
  )

  const settings = createMemo<DittoCodePreferences>(() => {
    const dittoCode = resolvedUser()?.preferences?.dittoCode
    return {
      model: dittoCode?.model ?? "",
      customInstructions: dittoCode?.customInstructions ?? "",
      harness: dittoCode?.harness ?? "",
    }
  })

  const mutation = useMutation(() => ({
    mutationFn: async (next: DittoCodePreferences) => {
      if (!user()?.uid) throw new Error("No user")
      return await updateUserPreferences({
        dittoCode: {
          model: next.model ?? "",
          customInstructions: next.customInstructions ?? "",
          harness: next.harness ?? "",
        },
      })
    },
  }))

  const save = async (patch: Partial<DittoCodePreferences>) => {
    const userId = user()?.uid
    if (!userId) throw new Error("No user")
    const next = { ...settings(), ...patch }
    const key = ["user", userId]
    await queryClient.cancelQueries({ queryKey: key })
    try {
      return await optimisticMutate(
        () => {
          const previousUser = queryClient.getQueryData<User>(key)
          queryClient.setQueryData<User>(key, (old) =>
            old
              ? {
                  ...old,
                  preferences: { ...old.preferences, dittoCode: { ...next } },
                }
              : old
          )
          return () => {
            queryClient.setQueryData(key, previousUser)
          }
        },
        () => mutation.mutate(next)
      )
    } catch (error) {
      console.error("Ditto Code settings update error:", error)
      throw error
    } finally {
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }

  return {
    get settings() {
      return settings()
    },
    get model() {
      return settings().model
    },
    get customInstructions() {
      return settings().customInstructions
    },
    get harness() {
      return settings().harness ?? ""
    },
    save,
    get isPending() {
      return mutation.isPending
    },
    get isLoading() {
      return resolvedUser() === undefined && userQuery.isPending
    },
  }
}
