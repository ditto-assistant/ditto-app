import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { Accessor, createEffect, createSignal, on, untrack } from "solid-js"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"
import { msg, useT } from "@/i18n"

const VOICE_STORAGE_KEY = "ditto:voice"
const DEFAULT_VOICE = "en-US-Chirp3-HD-Charon"

type VoicePreferenceMutation = {
  voice: string
  requestId: number
  userId: string | undefined
}

type VoicePreferenceMutationContext = {
  previousUser: User | undefined
  requestId: number
  userId: string | undefined
}

// Users can change voices faster than network saves settle. Track the newest
// request so stale successes or errors cannot overwrite the optimistic value.
let latestVoicePreferenceRequestId = 0

function getStoredVoice(): string {
  if (typeof window === "undefined") return DEFAULT_VOICE

  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) || DEFAULT_VOICE
  } catch {
    return DEFAULT_VOICE
  }
}

const [selectedVoice, setSelectedVoiceSignal] = createSignal(getStoredVoice())

function persistSelectedVoice(voice: string) {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(VOICE_STORAGE_KEY, voice)
    } catch {
      // localStorage can be unavailable in private browsing or test shims.
    }
  }
  setSelectedVoiceSignal(voice)
}

function isLatestVoicePreferenceRequest(requestId: number) {
  return requestId === latestVoicePreferenceRequestId
}

export function useVoicePreference(): {
  voice: Accessor<string>
  setVoice: (voice: string) => void
  isPending: Accessor<boolean>
} {
  const t = useT()
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()

  createEffect(
    on(
      () =>
        userQuery.isPending
          ? undefined
          : userQuery.data?.preferences?.voice?.readAloudVoice,
      (serverVoice) => {
        if (!serverVoice || serverVoice === untrack(selectedVoice)) return
        persistSelectedVoice(serverVoice)
      }
    )
  )

  const mutation = useMutation<
    User,
    Error,
    VoicePreferenceMutation,
    VoicePreferenceMutationContext
  >(() => ({
    scope: { id: "voice-preference" },
    mutationFn: ({ voice }) =>
      updateUserPreferences({ voice: { readAloudVoice: voice } }),
    onMutate: async ({ voice, requestId, userId }) => {
      if (!userId) return { previousUser: undefined, requestId, userId }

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
                  readAloudVoice: voice,
                },
              },
            }
          : current
      )

      return { previousUser, requestId, userId }
    },
    onSuccess: (updatedUser, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (!isLatestVoicePreferenceRequest(requestId)) return

      const userId = context?.userId ?? variables.userId
      if (!userId) return

      queryClient.setQueryData<User>(["user", userId], (currentUser) =>
        mergeUserProfileUpdate(currentUser, updatedUser)
      )
    },
    onError: (error, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (!isLatestVoicePreferenceRequest(requestId)) {
        console.error("Stale voice preference update error:", error)
        return
      }

      const userId = context?.userId ?? variables.userId
      if (context?.previousUser && userId) {
        queryClient.setQueryData(["user", userId], context.previousUser)
      }
      console.error("Voice preference update error:", error)
      toast.error(t(msg("Couldn't save voice preference")))
    },
    onSettled: (_updatedUser, _error, variables, context) => {
      const requestId = context?.requestId ?? variables.requestId
      if (!isLatestVoicePreferenceRequest(requestId)) return

      const userId = context?.userId ?? variables.userId
      if (userId) {
        queryClient.invalidateQueries({ queryKey: ["user", userId] })
      }
    },
  }))

  function setVoice(voice: string) {
    const requestId = latestVoicePreferenceRequestId + 1
    latestVoicePreferenceRequestId = requestId

    persistSelectedVoice(voice)
    mutation.mutate({ voice, requestId, userId: user()?.uid })
  }

  return {
    voice: selectedVoice,
    setVoice,
    isPending: () => mutation.isPending,
  }
}
