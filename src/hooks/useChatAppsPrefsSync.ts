import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { User as FirebaseUser } from "firebase/auth"
import { createEffect, flush, onCleanup } from "solid-js"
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

interface AccountSyncState {
  pendingRevision: number
  unsyncedPayload: ChatAppsSyncPayload | null
  inFlightCount: number
  lastRetryDataUpdatedAt: number
}

function scopeAccountFromEffect(uid: string | null): void {
  setChatAppsPrefsAccount(uid, { flush: false })
  queueMicrotask(() => {
    flush()
  })
}

/**
 * Keeps per-user Apps tile layout (manual order and hidden apps) scoped to the
 * signed-in account and synchronized with `/api/v2/users/{uid}`.
 *
 * Local changes apply and persist to localStorage immediately for zero-flash
 * reloads, then debounce into a silent PATCH. Pending and failed sync state is
 * tracked per UID so account switches flush and preserve retries without
 * letting stale profile refetches overwrite unsaved local edits.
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
        scopeAccountFromEffect(uid)
      }
    )
    return
  }

  const userQuery = useUser()
  const activeQueryClient = queryClient

  let localRevision = 0
  let pendingPayload: ChatAppsSyncPayload | null = null
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  let lastScopedUid: string | null = null
  let lastScopedUser: FirebaseUser | null = null

  const accountStates = new Map<string, AccountSyncState>()
  const getAccountState = (uid: string): AccountSyncState => {
    let state = accountStates.get(uid)
    if (!state) {
      state = {
        pendingRevision: 0,
        unsyncedPayload: null,
        inFlightCount: 0,
        lastRetryDataUpdatedAt: 0,
      }
      accountStates.set(uid, state)
    }
    return state
  }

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
      const state = accountStates.get(variables.uid)
      if (state && variables.revision >= state.pendingRevision) {
        state.pendingRevision = 0
        state.unsyncedPayload = null
      }
      void activeQueryClient.invalidateQueries({
        queryKey: userQueryKey(variables.uid),
      })
    },
    onError: (error, variables) => {
      // Retain per-UID pendingRevision and unsyncedPayload even if the user
      // switched accounts while this PATCH was in flight so returning to the
      // account keeps local edits protected and retries reconciliation.
      const state = getAccountState(variables.uid)
      if (variables.revision >= state.pendingRevision) {
        state.unsyncedPayload = variables
      }
      console.warn("Chat apps preferences not synced:", error)
    },
    onSettled: (_data, _error, variables) => {
      const state = accountStates.get(variables.uid)
      if (state) {
        state.inFlightCount = Math.max(0, state.inFlightCount - 1)
      }
    },
  }))

  const dispatchMutation = (payload: ChatAppsSyncPayload): void => {
    const state = getAccountState(payload.uid)
    state.inFlightCount += 1
    mutation.mutate(payload)
  }

  const dispatchDeferredMutation = (payload: ChatAppsSyncPayload): void => {
    const state = getAccountState(payload.uid)
    state.inFlightCount += 1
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

  const retryUnsyncedForUid = (
    uid: string,
    freshUser: FirebaseUser | null,
    defer = false
  ): void => {
    if (pendingPayload?.uid === uid) return
    const state = accountStates.get(uid)
    if (!state || state.inFlightCount > 0 || !state.unsyncedPayload) return
    const payload: ChatAppsSyncPayload =
      freshUser && freshUser.uid === uid
        ? { ...state.unsyncedPayload, user: freshUser }
        : state.unsyncedPayload
    state.unsyncedPayload = null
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
        const previousUser = lastScopedUser
        const hadPendingForPrevious =
          previousUid !== null && pendingPayload?.uid === previousUid

        if (hadPendingForPrevious) {
          flushPendingSync(true)
        } else {
          if (syncTimer !== undefined) {
            clearTimeout(syncTimer)
            syncTimer = undefined
          }
          pendingPayload = null
          if (previousUid !== null) {
            retryUnsyncedForUid(previousUid, previousUser, true)
          }
        }

        lastScopedUid = uid
        lastScopedUser = authUser
        scopeAccountFromEffect(uid)

        if (uid) {
          const nextState = accountStates.get(uid)
          if (nextState?.unsyncedPayload && nextState.inFlightCount === 0) {
            nextState.lastRetryDataUpdatedAt = dataUpdatedAt
            retryUnsyncedForUid(uid, authUser, true)
          }
        }
      } else if (authUser) {
        lastScopedUser = authUser
      }

      if (!uid || pending || !chatApps) return
      const state = accountStates.get(uid)
      if (state && state.pendingRevision > 0) {
        if (
          state.unsyncedPayload &&
          pendingPayload?.uid !== uid &&
          state.inFlightCount === 0 &&
          dataUpdatedAt > state.lastRetryDataUpdatedAt
        ) {
          state.lastRetryDataUpdatedAt = dataUpdatedAt
          retryUnsyncedForUid(uid, authUser, true)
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
    const state = getAccountState(activeUid)
    localRevision += 1
    state.pendingRevision = localRevision
    state.unsyncedPayload = null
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
    if (syncTimer !== undefined) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => flushPendingSync(false), SYNC_DEBOUNCE_MS)
  })

  const onOnline = (): void => {
    if (!lastScopedUid) return
    retryUnsyncedForUid(lastScopedUid, lastScopedUser, false)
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
