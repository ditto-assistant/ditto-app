import { queryData } from "@/lib/queryData"
import { createEffect, type VoidComponent } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { normalizeUserHandle, type User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { resolveBrowserTimezone } from "@/lib/time"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey, useUser } from "@/hooks/useUser"

/**
 * Silently keeps each signed-in account's timezone in step with the device.
 */
export function useTimezoneSync(): void {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const attemptedUIDs = new Set<string>()

  createEffect(
    () => ({
      uid: user()?.uid,
      observedProfile: queryData(userQuery),
      placeholder: userQuery.isPlaceholderData,
    }),
    ({ uid, observedProfile, placeholder }) => {
      if (!uid || !observedProfile || placeholder || attemptedUIDs.has(uid)) {
        return
      }
      const profile = queryClient.getQueryData<User>(userQueryKey(uid))
      if (!profile) return

      const browser = resolveBrowserTimezone()
      const stored = profile.preferences?.timezone?.trim() ?? ""
      if (!browser || browser === stored) return

      attemptedUIDs.add(uid)
      void updateUserPreferences({ timezone: browser })
        .then((updated) => {
          queryClient.setQueryData(
            userQueryKey(uid),
            normalizeUserHandle(updated)
          )
        })
        .catch(() => {
          // Background sync is retried next session.
        })
    }
  )
}

export const TimezoneSync: VoidComponent = () => {
  useTimezoneSync()
  return null
}
