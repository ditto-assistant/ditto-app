import { optimisticMutate } from "@/lib/optimisticMutate"
import { queryData } from "@/lib/queryData"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import { Accessor, createEffect, createSignal, untrack } from "solid-js"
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

export function useVoicePreference(): {
  voice: Accessor<string>
  setVoice: (voice: string) => void
  isPending: Accessor<boolean>
} {
  const t = useT()
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()

  const [preparing, setPreparing] = createSignal(0)
  createEffect(
    () =>
      userQuery.isPending
        ? undefined
        : queryData(userQuery)?.preferences?.voice?.readAloudVoice,
    (serverVoice) => {
      if (
        !serverVoice ||
        untrack(preparing) > 0 ||
        serverVoice === untrack(selectedVoice)
      )
        return
      persistSelectedVoice(serverVoice)
    }
  )

  const mutation = useMutation(() => ({
    scope: { id: "voice-preference" },
    mutationFn: (variables: VoicePreferenceMutation) =>
      updateUserPreferences({ voice: { readAloudVoice: variables.voice } }),
  }))

  function setVoice(voice: string) {
    const requestId = ++latestVoicePreferenceRequestId
    const userId = user()?.uid
    const previousValue = untrack(selectedVoice)
    persistSelectedVoice(voice)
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
                          readAloudVoice: voice,
                        },
                      },
                    }
                  : current
              )
            }
            return () => {
              if (requestId !== latestVoicePreferenceRequestId) return
              if (previousUser && userId)
                queryClient.setQueryData(["user", userId], previousUser)
              persistSelectedVoice(previousValue)
            }
          },
          () => mutation.mutate({ voice: voice, requestId, userId })
        )
        if (requestId !== latestVoicePreferenceRequestId || !userId) return
        queryClient.setQueryData<User>(["user", userId], (current) =>
          mergeUserProfileUpdate(current, updatedUser)
        )
      } catch (error) {
        console.error("Voice preference update error:", error)
        if (requestId === latestVoicePreferenceRequestId)
          toast.error(t(msg("Couldn't save voice preference")))
      } finally {
        setPreparing((count) => count - 1)
        if (requestId === latestVoicePreferenceRequestId && userId) {
          void queryClient.invalidateQueries({ queryKey: ["user", userId] })
        }
      }
    })()
  }

  return {
    voice: selectedVoice,
    setVoice,
    isPending: () => preparing() > 0 || mutation.isPending,
  }
}
