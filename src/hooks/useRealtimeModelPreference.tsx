import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { Accessor, createEffect, createSignal, on, untrack } from "solid-js"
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

type RealtimeModelMutationContext = {
  previousModel: RealtimeModelPreference
  previousUser: User | undefined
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

  createEffect(
    on(
      () =>
        userQuery.isPending
          ? undefined
          : userQuery.data?.preferences.voice?.realtimeModel,
      (serverModel) => {
        if (!serverModel || serverModel === untrack(model)) return
        setModelSignal(serverModel)
      }
    )
  )

  const mutation = useMutation<
    User,
    Error,
    RealtimeModelMutation,
    RealtimeModelMutationContext
  >(() => ({
    scope: { id: "realtime-model-preference" },
    mutationFn: ({ model: nextModel }) =>
      updateUserPreferences({ voice: { realtimeModel: nextModel } }),
    onMutate: async ({ model: nextModel, requestId, userId }) => {
      const previousModel = untrack(model)
      setModelSignal(nextModel)
      if (!userId) {
        return {
          previousModel,
          previousUser: undefined,
          requestId,
          userId,
        }
      }

      await queryClient.cancelQueries({ queryKey: ["user", userId] })
      const previousUser = queryClient.getQueryData<User>(["user", userId])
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

      return { previousModel, previousUser, requestId, userId }
    },
    onSuccess: (updatedUser, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (requestId !== latestRealtimeModelRequestId) return
      const userId = context?.userId ?? variables.userId
      if (!userId) return
      queryClient.setQueryData<User>(["user", userId], (currentUser) =>
        mergeUserProfileUpdate(currentUser, updatedUser)
      )
    },
    onError: (error, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (requestId !== latestRealtimeModelRequestId) return
      if (context?.previousUser && context.userId) {
        queryClient.setQueryData(["user", context.userId], context.previousUser)
      }
      if (context) setModelSignal(context.previousModel)
      console.error("Realtime model preference update error:", error)
      toast.error(t(msg("Couldn't save live model preference")))
    },
    onSettled: (_updatedUser, _error, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (requestId !== latestRealtimeModelRequestId) return
      const userId = context?.userId ?? variables.userId
      if (userId) {
        queryClient.invalidateQueries({ queryKey: ["user", userId] })
      }
    },
  }))

  function setModel(nextModel: RealtimeModelPreference) {
    const requestId = latestRealtimeModelRequestId + 1
    latestRealtimeModelRequestId = requestId
    mutation.mutate({ model: nextModel, requestId, userId: user()?.uid })
  }

  return {
    model,
    setModel,
    isPending: () => mutation.isPending,
  }
}
