import type { User as FirebaseUser } from "firebase/auth"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, onCleanup } from "solid-js"
import { FLAG_PROMPT_AUTOCOMPLETE } from "@/api/features"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { optimisticMutate } from "@/lib/optimisticMutate"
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
  const [revision, setRevision] = createSignal(0, { ownedWrite: true })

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
  // The models behind suggestions don't run in a TEE.
  const teeOnly = () => currentProfile()?.preferences.teeOnly === true

  const mutation = useMutation<User, Error, PreferenceChange>(() => ({
    scope: { id: "prompt-autocomplete-preference" },
    mutationFn: ({ enabled, actor }) =>
      updateUserPreferences({ promptAutocomplete: enabled }, undefined, actor),
  }))

  return {
    ready,
    enabled,
    teeOnly,
    isPending: () => mutation.isPending,
    setEnabled: async (next: boolean): Promise<void> => {
      const actor = authUser()
      if (!actor || !ready() || mutation.isPending) return
      const key = userQueryKey(actor.uid)
      const write = (value: boolean | undefined) => {
        if (authUser()?.uid !== actor.uid) return
        client.setQueryData<User>(key, (current) =>
          current
            ? {
                ...current,
                preferences: {
                  ...current.preferences,
                  promptAutocomplete: value,
                },
              }
            : current
        )
      }
      try {
        const updated = await optimisticMutate(
          () => {
            void client.cancelQueries({ queryKey: key })
            const previous =
              client.getQueryData<User>(key)?.preferences.promptAutocomplete
            // Paint the opt-out for every composer before starting the request.
            write(next)
            return () => write(previous)
          },
          () => mutation.mutate({ enabled: next, actor })
        )
        write(updated.preferences.promptAutocomplete)
      } catch (error) {
        if (authUser()?.uid === actor.uid)
          toast.error(
            t(msg("Couldn't save prompt autocomplete setting. Try again."))
          )
        throw error
      }
    },
  }
}

/** Effective access combines the rollout flag with the user's saved choices. */
export function usePromptAutocomplete() {
  const feature = useFeature(FLAG_PROMPT_AUTOCOMPLETE)
  const preference = usePromptAutocompletePreference()
  return createMemo(
    () => feature() && preference.enabled() && !preference.teeOnly()
  )
}

// Inline suggestions follow the account-wide setting by default. Keep a
// separate opt-out for this account on this device, shared across composers.
const inlineKey = "ditto-inline-completion:"
const [inlineRevision, refreshInline] = createSignal(0)
export function useInlineCompletion() {
  const { user } = useAuth()
  const refresh = () => refreshInline((n) => n + 1)
  const sync = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(inlineKey)) refresh()
  }
  window.addEventListener("storage", sync)
  onCleanup(() => window.removeEventListener("storage", sync))
  const enabled = createMemo(() => {
    void inlineRevision()
    const uid = user()?.uid
    try {
      if (!uid) return false
      const choice = localStorage.getItem(inlineKey + uid)
      return choice === null || choice === "on"
    } catch {
      return false
    }
  })
  const t = useT()
  return {
    enabled,
    setEnabled(value: boolean) {
      const uid = user()?.uid
      if (!uid) return
      try {
        localStorage.setItem(inlineKey + uid, value ? "on" : "off")
        refresh()
      } catch {
        toast.error(
          t(msg("Couldn't save prompt autocomplete setting. Try again."))
        )
      }
    },
  }
}
