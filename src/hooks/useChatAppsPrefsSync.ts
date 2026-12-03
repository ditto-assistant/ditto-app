import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { User as FirebaseUser } from "firebase/auth"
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
import { userQueryKey, useUser } from "@/hooks/useUser"
import { queryData } from "@/lib/queryData"

const SYNC_DEBOUNCE_MS = 250

interface ChatAppsSyncPayload {
  uid: string
  user: FirebaseUser
  revision: number
  prefs: ChatAppsPrefs
}

/**
 * Keeps per-user Apps tile layout (manual order and hidden apps) scoped to the
 * signed-in account and synchronized with `/api/v2/users/{uid}`.
 *
 * Local changes apply and persist to localStorage immediately for zero-flash
 * reloads, then debounce into a silent PATCH. While a local write is pending
 * or unsynced after a transient failure, stale profile refetches are ignored
 * so tiles never snap back, and failed edits retry on reconnection or the next
 * profile refresh.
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
        setChatAppsPrefsAccount(uid, { flush: false })
      }
    )
    return
  }

  const userQuery = useUser()
  const activeQueryClient = queryClient

  let localRevision = 0
  let pendingRevision = 0
  let pendingPayload: ChatAppsSyncPayload | null = null
  let unsyncedPayload: ChatAppsSyncPayload | null = null
  let inFlightCount = 0
  let lastRetryDataUpdatedAt = 0
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  let lastScopedUid: string | null = null
  let lastScopedUser: FirebaseUser | null = null

  const mutation = useMutation<User, Error, ChatAppsSyncPayload>(() => ({
    scope: { id: "v2-chat-apps-prefs" },
    mutationFn: (payload) => {
      void activeQueryClient.cancelQueries({
        queryKey: userQueryKey(payload.uid),
      })
      return updateUserPreferences(
        {
          chatApps: {
            order: [...payload.prefs.order],
            hiddenApps: [...payload.prefs.hiddenApps],
          },
        },
        undefined,
        payload.user
      )
    },
    onSuccess: (updatedUser, variables) => {
      void activeQueryClient.cancelQueries({
        queryKey: userQueryKey(variables.uid),
      })
      activeQueryClient.setQueryData<User>(
        userQueryKey(variables.uid),
        (current) => mergeUserProfileUpdate(current, updatedUser)
      )
      if (
        variables.uid === lastScopedUid &&
        variables.revision >= pendingRevision
      ) {
        pendingRevision = 0
        unsyncedPayload = null
      }
      void activeQueryClient.invalidateQueries({
        queryKey: userQueryKey(variables.uid),
      })
    },
    onError: (error, variables) => {
      // Keep pendingRevision and unsyncedPayload set until a later sync
      // succeeds so stale profile refetches cannot overwrite unsaved local
      // preferences.
      if (
        variables.uid === lastScopedUid &&
        variables.revision >= pendingRevision
      ) {
        unsyncedPayload = variables
      }
      console.warn("Chat apps preferences not synced:", error)
    },
    onSettled: () => {
      inFlightCount = Math.max(0, inFlightCount - 1)
    },
  }))

  const dispatchMutation = (payload: ChatAppsSyncPayload): void => {
    inFlightCount += 1
    mutation.mutate(payload)
  }

  const dispatchDeferredMutation = (payload: ChatAppsSyncPayload): void => {
    inFlightCount += 1
    queueMicrotask(() => {
      mutation.mutate(payload)
    })
  }

  const flushPendingSync = (defer = false): void => {
    if (syncTimer !== undefined) {
      clearTimeout(syncTimer)
      syncTimer = undefined
    }
    const payload = pendingPayload
    pendingPayload = null
    if (!payload) return
    if (defer) {
      dispatchDeferredMutation(payload)
    } else {
      dispatchMutation(payload)
    }
  }

  const retryUnsyncedPayload = (defer = false): void => {
    if (pendingPayload !== null || inFlightCount > 0) return
    const payload = unsyncedPayload
    if (!payload || payload.uid !== lastScopedUid) return
    unsyncedPayload = null
    if (defer) {
      dispatchDeferredMutation(payload)
    } else {
      dispatchMutation(payload)
    }
  }

  // Scope localStorage cache and hydrate from the settled server profile in ONE
  // effect so account scoping always precedes remote hydration within a flush.
  createEffect(
    () => {
      const authUser = user()
      return {
        uid: authUser?.uid ?? null,
        authUser,
        pending: userQuery.isPending,
        dataUpdatedAt: userQuery.dataUpdatedAt,
        chatApps: userQuery.isPending
          ? undefined
          : queryData(userQuery)?.preferences?.chatApps,
      }
    },
    ({
      uid,
      authUser,
      pending,
      dataUpdatedAt,
      chatApps,
    }: {
      uid: string | null
      authUser: FirebaseUser | null
      pending: boolean
      dataUpdatedAt: number
      chatApps: ChatAppsPreferences | undefined
    }) => {
      if (uid !== lastScopedUid) {
        const previousUid = lastScopedUid
        const hadPending =
          pendingPayload !== null && pendingPayload.uid === previousUid
        const fallbackUnsynced =
          !hadPending &&
          unsyncedPayload !== null &&
          unsyncedPayload.uid === previousUid
            ? unsyncedPayload
            : null

        if (hadPending) {
          flushPendingSync(true)
        } else {
          if (syncTimer !== undefined) {
            clearTimeout(syncTimer)
            syncTimer = undefined
          }
          pendingPayload = null
          if (fallbackUnsynced) {
            dispatchDeferredMutation(fallbackUnsynced)
          }
        }

        lastScopedUid = uid
        lastScopedUser = authUser
        pendingRevision = 0
        unsyncedPayload = null
        lastRetryDataUpdatedAt = 0
        setChatAppsPrefsAccount(uid, { flush: false })
      } else if (authUser) {
        lastScopedUser = authUser
      }

      if (!uid || pending || !chatApps) return
      if (pendingRevision > 0) {
        if (
          unsyncedPayload &&
          unsyncedPayload.uid === uid &&
          pendingPayload === null &&
          inFlightCount === 0 &&
          dataUpdatedAt > lastRetryDataUpdatedAt
        ) {
          lastRetryDataUpdatedAt = dataUpdatedAt
          retryUnsyncedPayload(true)
        }
        return
      }
      applyRemoteChatAppsPrefs(
        uid,
        {
          order: chatApps.order ? [...chatApps.order] : [],
          hiddenApps: chatApps.hiddenApps ? [...chatApps.hiddenApps] : [],
        },
        { flush: false }
      )
    }
  )

  // Push local reorders and hide/show edits to the user profile.
  const unsubscribe = subscribeChatAppsPrefsChanges((prefs, uid) => {
    const authUser = user()
    const activeUid = uid ?? authUser?.uid ?? null
    if (!activeUid) return
    const payloadUser =
      authUser?.uid === activeUid
        ? authUser
        : lastScopedUser?.uid === activeUid
          ? lastScopedUser
          : null
    if (!payloadUser) return
    localRevision += 1
    pendingRevision = localRevision
    const payload: ChatAppsSyncPayload = {
      uid: activeUid,
      user: payloadUser,
      revision: localRevision,
      prefs: {
        order: [...prefs.order],
        hiddenApps: [...prefs.hiddenApps],
      },
    }
    pendingPayload = payload
    unsyncedPayload = null
    if (syncTimer !== undefined) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => flushPendingSync(false), SYNC_DEBOUNCE_MS)
  })

  const onOnline = (): void => {
    retryUnsyncedPayload(false)
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline)
  }

  onCleanup(() => {
    unsubscribe()
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline)
    }
    flushPendingSync(false)
  })
}
