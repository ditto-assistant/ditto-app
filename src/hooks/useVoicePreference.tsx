import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { Accessor, createEffect, createSignal, on, untrack } from "solid-js"
import { normalizeUserHandle, type User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"

const VOICE_STORAGE_KEY = "ditto:voice"
const DEFAULT_VOICE = "en-US-Chirp3-HD-Charon"

function getVoiceStorage(): Storage | null {
  if (typeof window === "undefined") return null

  try {
    const storage = window.localStorage
    if (
      typeof storage?.getItem === "function" &&
      typeof storage?.setItem === "function"
    ) {
      return storage
    }
  } catch {
    return null
  }

  return null
}

function getStoredVoice(): string {
  return getVoiceStorage()?.getItem(VOICE_STORAGE_KEY) || DEFAULT_VOICE
}

const [selectedVoice, setSelectedVoiceSignal] = createSignal(getStoredVoice())

function persistSelectedVoice(voice: string) {
  getVoiceStorage()?.setItem(VOICE_STORAGE_KEY, voice)
  setSelectedVoiceSignal(voice)
}

export function useVoicePreference(): {
  voice: Accessor<string>
  setVoice: (voice: string) => void
  isPending: Accessor<boolean>
} {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()

  createEffect(
    on(
      () => userQuery.data?.preferences?.voice?.readAloudVoice,
      (serverVoice) => {
        if (!serverVoice || serverVoice === untrack(selectedVoice)) return
        persistSelectedVoice(serverVoice)
      }
    )
  )

  const mutation = useMutation(() => ({
    mutationFn: (voice: string) =>
      updateUserPreferences({ voice: { readAloudVoice: voice } }),
    onMutate: async (voice) => {
      const userId = user()?.uid
      if (!userId) return { previousUser: undefined, userId }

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

      return { previousUser, userId }
    },
    onSuccess: (updatedUser) => {
      const userId = user()?.uid
      if (!userId) return

      queryClient.setQueryData(
        ["user", userId],
        normalizeUserHandle(updatedUser)
      )
    },
    onError: (error, _voice, context) => {
      if (context?.previousUser && context.userId) {
        queryClient.setQueryData(["user", context.userId], context.previousUser)
      }
      console.error("Voice preference update error:", error)
      toast.error("Couldn't save voice preference")
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    },
  }))

  function setVoice(voice: string) {
    persistSelectedVoice(voice)
    mutation.mutate(voice)
  }

  return {
    voice: selectedVoice,
    setVoice,
    isPending: () => mutation.isPending,
  }
}
