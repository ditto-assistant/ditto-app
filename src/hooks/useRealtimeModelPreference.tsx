import { optimisticMutate } from "@/lib/optimisticMutate"
import { queryData } from "@/lib/queryData"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import { Accessor, createEffect, createSignal, untrack } from "solid-js"
import type { User, VoicePreferences } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"
import { msg, useT } from "@/i18n"

export type RealtimeModelPreference = NonNullable<
  VoicePreferences["realtimeModel"]
>

export const DEFAULT_REALTIME_MODEL: RealtimeModelPreference = "smart"

type RealtimeModelMutation = {
  model: RealtimeModelPreference
  requestId: number
  userId: string | undefined
}

let latestRealtimeModelRequestId = 0

export function useRealtimeModelPreference(): {
  model: Accessor<RealtimeModelPreference>
  setModel: (model: RealtimeModelPreference) => void
  isPending: Accessor<boolean>
} {
  const t = useT()
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const [model, setModelSignal] = createSignal<RealtimeModelPreference>(
    DEFAULT_REALTIME_MODEL
  )

  const [preparing, setPreparing] = createSignal(0)
  createEffect(
    () =>
      userQuery.isPending
        ? undefined
        : queryData(userQuery)?.preferences.voice?.realtimeModel,
    (serverModel) => {
      if (
        !serverModel ||
        untrack(preparing) > 0 ||
        serverModel === untrack(model)
      )
        return
      setModelSignal(serverModel)
    }
  )

  const mutation = useMutation(() => ({
    scope: { id: "realtime-model-preference" },
    mutationFn: (variables: RealtimeModelMutation) =>
      updateUserPreferences({ voice: { realtimeModel: variables.model } }),
  }))

  function setModel(nextModel: RealtimeModelPreference) {
    const requestId = ++latestRealtimeModelRequestId
    const userId = user()?.uid
    const previousValue = untrack(model)
    setModelSignal(nextModel)
    setPreparing((count) => count + 1)
    void (async () => {
      if (userId)
        await queryClient.cancelQueries({ queryKey: ["user", userId] })
      const previousUser = userId
        ? queryClient.getQueryData<User>(["user", userId])
        : undefined
      try {
        const updatedUser = await optimisticMutate(
          () => {
            if (userId) {
              queryClient.setQueryData<User>(["user", userId], (current) =>
                current
                  ? {
                      ...current,
                      preferences: {
                        ...current.preferences,
                        voice: {
                          ...current.preferences.voice,
                          realtimeModel: nextModel,
                        },
                      },
                    }
                  : current
              )
            }
            return () => {
              if (requestId !== latestRealtimeModelRequestId) return
              if (requestId !== latestRealtimeModelRequestId) return
              if (previousUser && userId)
                queryClient.setQueryData(["user", userId], previousUser)
              setModelSignal(previousValue)
            }
          },
          () => mutation.mutate({ model: nextModel, requestId, userId })
        )
        if (requestId !== latestRealtimeModelRequestId || !userId) return
        queryClient.setQueryData<User>(["user", userId], (current) =>
          mergeUserProfileUpdate(current, updatedUser)
        )
      } catch (error) {
        console.error("Realtime model preference update error:", error)
        if (requestId === latestRealtimeModelRequestId)
          toast.error(t(msg("Couldn't save live model preference")))
      } finally {
        setPreparing((count) => count - 1)
        if (requestId === latestRealtimeModelRequestId && userId) {
          void queryClient.invalidateQueries({ queryKey: ["user", userId] })
        }
      }
    })()
  }

  return {
    model,
    setModel,
    isPending: () => preparing() > 0 || mutation.isPending,
  }
}
