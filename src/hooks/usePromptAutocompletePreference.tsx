import type { User as FirebaseUser } from "firebase/auth"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, onCleanup } from "solid-js"
import { FLAG_PROMPT_AUTOCOMPLETE } from "@/api/features"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"

type PreferenceChange = {
  enabled: boolean
  actor: FirebaseUser
}

/** Account-backed preference; a missing stored choice defaults on, never a
 * missing or unresolved account. Cache reads avoid registering shell Suspense.
 */
export function usePromptAutocompletePreference() {
  const { user: authUser } = useAuth()
  const profile = useUser()
  const client = useQueryClient()
  const t = useT()
  const [revision, setRevision] = createSignal(0)

  onCleanup(
    client.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      if (
        (event.type === "updated" ||
          event.type === "added" ||
          event.type === "removed") &&
        key[0] === "user" &&
        key[1] === authUser()?.uid
      ) {
        setRevision((value) => value + 1)
      }
    })
  )

  const currentProfile = createMemo(() => {
    void revision()
    const uid = authUser()?.uid
    if (!uid || profile.status !== "success" || profile.isPlaceholderData)
      return undefined
    return client.getQueryData<User>(userQueryKey(uid))
  })
  const ready = () => currentProfile() !== undefined
  const enabled = () =>
    ready() && currentProfile()?.preferences.promptAutocomplete !== false

  const mutation = useMutation<
    User,
    Error,
    PreferenceChange,
    { previous: boolean | undefined }
  >(() => ({
    scope: { id: "prompt-autocomplete-preference" },
    mutationFn: ({ enabled, actor }) =>
      updateUserPreferences({ promptAutocomplete: enabled }, undefined, actor),
    onMutate: ({ enabled, actor }) => {
      const key = userQueryKey(actor.uid)
      void client.cancelQueries({ queryKey: key })
      const previous =
        client.getQueryData<User>(key)?.preferences.promptAutocomplete
      // Synchronous optimistic write reaches every mounted composer before the
      // network request starts, so turning this off stops paid suggestions.
      client.setQueryData<User>(key, (current) =>
        current
          ? {
              ...current,
              preferences: {
                ...current.preferences,
                promptAutocomplete: enabled,
              },
            }
          : current
      )
      return { previous }
    },
    onSuccess: (updated, { actor }) => {
      if (authUser()?.uid !== actor.uid) return
      client.setQueryData<User>(userQueryKey(actor.uid), (current) =>
        current
          ? {
              ...current,
              preferences: {
                ...current.preferences,
                promptAutocomplete: updated.preferences.promptAutocomplete,
              },
            }
          : current
      )
    },
    onError: (_error, { actor }, context) => {
      if (authUser()?.uid !== actor.uid) return
      client.setQueryData<User>(userQueryKey(actor.uid), (current) =>
        current
          ? {
              ...current,
              preferences: {
                ...current.preferences,
                promptAutocomplete: context?.previous,
              },
            }
          : current
      )
      toast.error(
        t(msg("Couldn't save prompt autocomplete setting. Try again."))
      )
    },
  }))

  return {
    ready,
    enabled,
    isPending: () => mutation.isPending,
    setEnabled: async (next: boolean): Promise<void> => {
      const actor = authUser()
      if (!actor || !ready() || mutation.isPending) return
      await mutation.mutateAsync({ enabled: next, actor })
    },
  }
}

/** Effective access combines the rollout flag with the user's saved choice. */
export function usePromptAutocomplete() {
  const feature = useFeature(FLAG_PROMPT_AUTOCOMPLETE)
  const preference = usePromptAutocompletePreference()
  return createMemo(() => feature() && preference.enabled())
}
