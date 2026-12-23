import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal } from "solid-js"
import type { User } from "@/api/getUser"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey, type useUser } from "@/hooks/useUser"
import { hasErrorStatus } from "@/types/errors"

// Tool switches share the profile query. A reset must neither register their
// render boundary with Solid Query nor temporarily replace saved preferences
// with defaults. Read only the current user's cache and retain it while pending.
export function useRetainedUserTools(
  query: Pick<ReturnType<typeof useUser>, "dataUpdatedAt" | "error">
) {
  const { user } = useAuth()
  const client = useQueryClient()
  const [tools, setTools] = createSignal<User["preferences"]["tools"]>()
  let uid = user()?.uid
  createEffect(
    () => ({
      nextUID: user()?.uid,
      updatedAt: query.dataUpdatedAt,
      error: query.error,
    }),
    ({ nextUID, error }) => {
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        setTools(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setTools(undefined)
        return
      }
      const profile = client.getQueryData<User>(userQueryKey(nextUID))
      if (profile !== undefined) setTools(() => profile.preferences?.tools)
    }
  )
  return tools
}
