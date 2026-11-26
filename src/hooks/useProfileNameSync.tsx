import { queryData } from "@/lib/queryData"
import { createEffect, createSignal, type VoidComponent } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { normalizeUserHandle, type User } from "@/api/getUser"
import { updateUserName } from "@/api/updateUserName"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey, useUser } from "@/hooks/useUser"
import {
  firstNameFromDisplayName,
  lastNameFromDisplayName,
} from "@/lib/displayName"

const [syncingUID, setSyncingUID] = createSignal<string | null>(null)

/**
 * True while ProfileNameSync is backfilling an account's missing backend name
 * from its auth-provider display name, so onboarding does not flash a redundant
 * name prompt before the backfill settles.
 */
export function isProfileNameSyncing(uid: string | undefined): boolean {
  return Boolean(uid && syncingUID() === uid)
}

/**
 * Silently backfills the backend profile name from the Firebase auth provider's
 * displayName (e.g. Google OAuth) when the backend profile has no first name
 * yet. Never overwrites an existing name.
 */
export function useProfileNameSync(): void {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const attemptedUIDs = new Set<string>()

  createEffect(
    () => ({
      uid: user()?.uid,
      displayName: user()?.displayName,
      observedProfile: queryData(userQuery),
      placeholder: userQuery.isPlaceholderData,
    }),
    ({ uid, displayName, observedProfile, placeholder }) => {
      if (!uid || !observedProfile || placeholder || attemptedUIDs.has(uid)) {
        return
      }
      const profile = queryClient.getQueryData<User>(userQueryKey(uid))
      if (!profile || profile.firstName?.trim()) return

      const firstName = firstNameFromDisplayName(displayName)
      const lastName =
        profile.lastName?.trim() || lastNameFromDisplayName(displayName)
      if (!firstName) return

      attemptedUIDs.add(uid)
      setSyncingUID(uid)
      void updateUserName(
        { firstName, lastName, onlyIfEmpty: true },
        { expectedUserID: uid }
      )
        .then((result) => {
          if (result.ok) {
            const key = userQueryKey(uid)
            const current = queryClient.getQueryData<User>(key)
            const updated = normalizeUserHandle(result.ok)
            queryClient.setQueryData(
              key,
              current
                ? {
                    ...updated,
                    ...current,
                    firstName: current.firstName?.trim()
                      ? current.firstName
                      : updated.firstName,
                    lastName: current.lastName?.trim()
                      ? current.lastName
                      : updated.lastName,
                  }
                : updated
            )
          }
        })
        .catch(() => {
          // Best-effort backfill; onboarding or Settings can still capture the name.
        })
        .finally(() => {
          setSyncingUID((current) => (current === uid ? null : current))
        })
    }
  )
}

export const ProfileNameSync: VoidComponent = () => {
  useProfileNameSync()
  return null
}
