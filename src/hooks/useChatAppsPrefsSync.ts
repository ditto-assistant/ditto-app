import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createEffect, onCleanup } from "solid-js"
import type { ChatAppsPreferences, User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import {
  applyRemoteChatAppsPrefs,
  type ChatAppsPrefs,
  setChatAppsPrefsAccount,
  subscribeChatAppsPrefsChanges,
} from "@/components/shell/chatAppsPrefs"
import { useAuth } from "@/hooks/useAuth"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import { queryData } from "@/lib/queryData"

const SYNC_DEBOUNCE_MS = 250

interface ChatAppsSyncPayload {
  uid: string
  revision: number
  prefs: ChatAppsPrefs
}

/**
 * Keeps per-user Apps tile layout (manual order and hidden apps) scoped to the
 * signed-in account and synchronized with `/api/v2/users/{uid}`.
 *
 * Local changes apply and persist to localStorage immediately for zero-flash
 * reloads, then debounce into a silent PATCH. While a local write is pending,
 * stale profile refetches are ignored so tiles never snap back mid-edit.
 */
export function useChatAppsPrefsSync(): void {
  const { user } = useAuth()

  let queryClient: ReturnType<typeof useQueryClient> | null = null
  try {
    queryClient = useQueryClient()
  } catch {
    queryClient = null
  }

  if (!queryClient) {
    createEffect(
      () => user()?.uid ?? null,
      (uid) => {
        setChatAppsPrefsAccount(uid)
      }
    )
    return
  }

  const userQuery = useUser()
  const activeQueryClient = queryClient

  let localRevision = 0
  let pendingRevision = 0
  let pendingPayload: ChatAppsSyncPayload | null = null
  let syncTimer: ReturnType<typeof setTimeout> | undefined

  const mutation = useMutation<User, Error, ChatAppsSyncPayload>(() => ({
    scope: { id: "v2-chat-apps-prefs" },
    mutationFn: ({ prefs }) =>
      updateUserPreferences({
        chatApps: {
          order: [...prefs.order],
          hiddenApps: [...prefs.hiddenApps],
        },
      }),
    onSuccess: (updatedUser, variables) => {
      activeQueryClient.setQueryData<User>(["user", variables.uid], (current) =>
        mergeUserProfileUpdate(current, updatedUser)
      )
      if (variables.revision >= pendingRevision) {
        pendingRevision = 0
      }
    },
    onError: (error, variables) => {
      if (variables.revision >= pendingRevision) {
        pendingRevision = 0
      }
      console.warn("Chat apps preferences not synced:", error)
    },
  }))

  const flushPendingSync = (): void => {
    if (syncTimer !== undefined) {
      clearTimeout(syncTimer)
      syncTimer = undefined
    }
    const payload = pendingPayload
    pendingPayload = null
    if (!payload) return
    mutation.mutate(payload)
  }

  let lastScopedUid: string | null = null

  // Scope localStorage cache and hydrate from the settled server profile in ONE
  // effect so account scoping always precedes remote hydration within a flush.
  createEffect(
    () => ({
      uid: user()?.uid ?? null,
      pending: userQuery.isPending,
      chatApps: userQuery.isPending
        ? undefined
        : queryData(userQuery)?.preferences?.chatApps,
    }),
    ({
      uid,
      pending,
      chatApps,
    }: {
      uid: string | null
      pending: boolean
      chatApps: ChatAppsPreferences | undefined
    }) => {
      if (uid !== lastScopedUid) {
        lastScopedUid = uid
        if (syncTimer !== undefined) {
          clearTimeout(syncTimer)
          syncTimer = undefined
        }
        pendingPayload = null
        pendingRevision = 0
        setChatAppsPrefsAccount(uid)
      }
      if (!uid || pending || !chatApps) return
      if (pendingRevision > 0) return
      applyRemoteChatAppsPrefs(uid, {
        order: chatApps.order ? [...chatApps.order] : [],
        hiddenApps: chatApps.hiddenApps ? [...chatApps.hiddenApps] : [],
      })
    }
  )

  // Push local reorders and hide/show edits to the user profile.
  const unsubscribe = subscribeChatAppsPrefsChanges((prefs, uid) => {
    const activeUid = uid ?? user()?.uid ?? null
    if (!activeUid) return
    localRevision += 1
    pendingRevision = localRevision
    pendingPayload = {
      uid: activeUid,
      revision: localRevision,
      prefs: {
        order: [...prefs.order],
        hiddenApps: [...prefs.hiddenApps],
      },
    }
    if (syncTimer !== undefined) clearTimeout(syncTimer)
    syncTimer = setTimeout(flushPendingSync, SYNC_DEBOUNCE_MS)
  })

  onCleanup(() => {
    unsubscribe()
    flushPendingSync()
  })
}
