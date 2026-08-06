import { type Component, createEffect } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { normalizeUserHandle } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { getBrowserTimezone } from "@/lib/time"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey, useUser } from "@/hooks/useUser"

// The server needs the user's IANA zone to answer temporal memory questions.
// "Yesterday", "last week" and a per-day timeline are all cut at a day boundary,
// and a boundary is only meaningful in a zone: measured on a real graph, 31% of
// memories land in a different day under UTC than under America/Los_Angeles.
// Nothing else in the product asks the user for their zone, and asking would be
// a strange thing to ask — the device already knows.
//
// So the client tells it, silently, once per session and only when it has
// changed. This is a background correction, not a preference the user set: no
// toast, no error surface. If it fails, the next session tries again and the
// server falls back to UTC in the meantime.

/**
 * Keeps the user's stored IANA timezone in step with the device's.
 *
 * Mount once, high in the tree. Runs at most one write per session, and only
 * when the stored zone actually differs.
 */
export function useTimezoneSync(): void {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  let attempted = false

  createEffect(() => {
    const uid = user()?.uid
    const profile = userQuery.data
    // Wait for a real profile: acting on `undefined` would read as "no stored
    // zone" and write on every cold start.
    if (!uid || !profile || attempted) return

    const browser = getBrowserTimezone()
    const stored = profile.preferences?.timezone?.trim() ?? ""
    if (!browser || browser === stored) return

    attempted = true
    void updateUserPreferences({ timezone: browser })
      .then((updated) => {
        // Normalized the same way useUser does, so the cache never holds a
        // differently-shaped user than a refetch would produce.
        queryClient.setQueryData(
          userQueryKey(uid),
          normalizeUserHandle(updated)
        )
      })
      .catch(() => {
        // Deliberately silent. The user did not ask for this, the server falls
        // back to UTC without it, and the next session retries.
      })
  })
}

/** Mount-and-forget wrapper, for placing the sync in the app tree. */
export const TimezoneSync: Component = () => {
  useTimezoneSync()
  return null
}
