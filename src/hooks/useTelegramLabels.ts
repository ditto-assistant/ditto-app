import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal } from "solid-js"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import type { TelegramContact } from "@/lib/telegramContact"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"
import { useAuth } from "./useAuth"
import { userQueryKey } from "./useUser"

// Shell already fetches the profile. Follow its UID-specific cache without
// subscribing the transcript to a suspense-backed profile resource.
export function useTelegramLabels() {
  const { user } = useAuth()
  const client = useQueryClient()
  const revision = useQueryCacheRevision(() => userQueryKey(user()?.uid))
  const [pending, setPending] = createSignal(false)
  const labels = createMemo(() => {
    const uid = user()?.uid
    revision()
    const preferences = uid
      ? client.getQueryData<User>(userQueryKey(uid))?.preferences
      : null
    return preferences
      ? new Set(preferences.telegramAgentLabels ?? [])
      : undefined
  })
  return {
    pending,
    ready: () => !!labels(),
    has: (contact?: TelegramContact) =>
      !!contact &&
      contact.uid === user()?.uid &&
      (labels()?.has(contact.digest) ?? contact.localOnly()),
    async save(contact: TelegramContact, enabled: boolean) {
      const owner = user()
      if (!owner || owner.uid !== contact.uid || pending() || !labels()) return
      const queryKey = userQueryKey(owner.uid)
      setPending(true)
      try {
        const saved = await updateUserPreferences(
          { telegramAgentLabel: { key: contact.digest, enabled } },
          undefined,
          owner
        )
        if (user() !== owner) return
        const keys = saved.preferences.telegramAgentLabels
        if (!keys || keys.includes(contact.digest) !== enabled)
          throw new Error("Label update was not confirmed")
        await client.cancelQueries({ queryKey, exact: true })
        if (user() !== owner) return
        client.setQueryData<User>(
          queryKey,
          (current) =>
            current && {
              ...current,
              preferences: {
                ...current.preferences,
                // Other contacts may have been edited since this request began.
                telegramAgentLabels: [
                  ...(current.preferences.telegramAgentLabels ?? []).filter(
                    (key) => key !== contact.digest
                  ),
                  ...(enabled ? [contact.digest] : []),
                ],
              },
            }
        )
        contact.forgetLocal()
      } finally {
        setPending(false)
      }
    },
  }
}
