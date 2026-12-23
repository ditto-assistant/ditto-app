import { queryData } from "@/lib/queryData"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  flush,
  untrack,
} from "solid-js"
import type { SidebarPreferences, User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"
import { useUser } from "@/hooks/useUser"
import {
  type ChatsOrganize,
  type ChatsSidebarPrefs,
  type ChatsSort,
  loadDeviceOverride,
  loadManualOrder,
  loadSyncedCache,
  mergeVisibleManualOrder,
  moveManualId,
  persistDeviceOverride,
  persistManualOrder,
  persistSyncedCache,
  resolveChatsSidebarPrefs,
} from "@/components/shell/chatsSidebarPrefs"

/**
 * Module-level state, not per-component: the menu trigger renders in the
 * desktop context header AND in the mobile Chats drawer header, while the list
 * it controls lives in a third component. A shared signal keeps all three in
 * agreement without prop-drilling through the shell.
 */
const [deviceOverride, setDeviceOverride] = createSignal(loadDeviceOverride())
const [syncedCache, setSyncedCache] = createSignal(loadSyncedCache())
const [serverPrefs, setServerPrefs] = createSignal<
  Partial<ChatsSidebarPrefs> | undefined
>(undefined)
// The old one-list preference was the default, not consent to mixed Recents.
// A new view always starts at Agents; only this explicit selection exposes it.
const [explicitView, setExplicitView] = createSignal<ChatsOrganize>("by-agent")
export const chatsExplicitView = explicitView
/** Restore the complete directory before an explicit "All chats" navigation. */
export const showAllChats = (): void => {
  setExplicitView("by-agent")
}
/**
 * A backend that has never heard of this preference rejects the PATCH. The
 * choice still applies locally, so stop asking rather than 400 on every click.
 */
let syncUnsupported = false

/** App grouping is an explicit local view; older profile schemas cannot store it. */
type SyncedChatsSidebarPrefs = Partial<{
  organize: Exclude<ChatsOrganize, "by-app">
  sort: ChatsSort
}>

const [manualScope, setManualScope] = createSignal("")
const [manualOrders, setManualOrders] = createSignal<Record<string, string[]>>(
  {}
)

const effective = (): ChatsSidebarPrefs =>
  resolveChatsSidebarPrefs({
    server: serverPrefs(),
    cached: syncedCache(),
    device: deviceOverride(),
  })

export interface ChatsSidebarPrefsController {
  organize: Accessor<ChatsOrganize>
  sort: Accessor<ChatsSort>
  /** True while this device pins either axis locally. */
  deviceOnly: Accessor<boolean>
  setOrganize: (value: ChatsOrganize) => void
  setSort: (value: ChatsSort) => void
  setDeviceOnly: (on: boolean) => void
  /** Stored order for one list ("root", or a contact's folder key). */
  manualOrder: (list: string) => readonly string[]
  /**
   * Writes `ids` as the order for `list` only if nothing is stored yet, so
   * turning manual order on adopts the arrangement already on screen instead
   * of treating every row as unknown (which would scatter them by recency).
   */
  seedManualOrder: (list: string, ids: readonly string[]) => void
  /** Moves `id` within `list` and persists the result for this account+graph. */
  moveInManualOrder: (
    list: string,
    ids: readonly string[],
    id: string,
    toIndex: number
  ) => void
}

export function useChatsSidebarPrefs(): ChatsSidebarPrefsController {
  const { user } = useAuth()
  const userQuery = useUser()
  const activeKgID = useActiveGraphKgID()
  const queryClient = useQueryClient()

  // Adopt the account value once /users/{id} settles. Guarded on isPending
  // because this hook runs in always-mounted shell chrome: a tracked read of
  // .data while pending would register the app-root Suspense owner and let a
  // later user-query reset remount #main-content (see AGENTS.md).
  createEffect(
    () =>
      userQuery.isPending
        ? undefined
        : queryData(userQuery)?.preferences.sidebar,
    (sidebar: SidebarPreferences | undefined) => {
      if (userQuery.isPending) return
      const next: Partial<ChatsSidebarPrefs> = {
        ...(sidebar?.organize ? { organize: sidebar.organize } : {}),
        ...(sidebar?.sort ? { sort: sidebar.sort } : {}),
      }
      setServerPrefs(next)
      // Mirror it so the next cold start paints the account's choice rather
      // than the default.
      if (Object.keys(next).length > 0) {
        setSyncedCache(next)
        persistSyncedCache(next)
      }
    }
  )

  // Manual order is graph-scoped: an id list from another graph means nothing.
  createEffect(
    () => ({ uid: user()?.uid, kgID: activeKgID() }),
    ({ uid, kgID }) => {
      if (!uid || kgID === undefined) return
      const scope = `${uid}:${kgID}`
      if (scope === untrack(manualScope)) return
      setExplicitView("by-agent")
      setManualScope(scope)
      setManualOrders(loadManualOrder(uid, kgID))
    }
  )

  const mutation = useMutation<User, Error, SyncedChatsSidebarPrefs>(() => ({
    scope: { id: "v2-chats-sidebar-prefs" },
    mutationFn: (prefs) => updateUserPreferences({ sidebar: prefs }),
    onSuccess: (updatedUser) => {
      const uid = user()?.uid
      if (!uid) return
      queryClient.setQueryData<User>(["user", uid], (current) =>
        mergeUserProfileUpdate(current, updatedUser)
      )
    },
    onError: (error) => {
      // Deliberately NOT rolling back the local signal. This preference is
      // cosmetic and already stored on the device; reverting the list a second
      // after the user chose would read as the menu being broken.
      syncUnsupported = true
      console.warn("Chats sidebar preference not synced:", error)
    },
  }))

  const write = (next: SyncedChatsSidebarPrefs): void => {
    if (deviceOverride()) {
      const merged = { ...deviceOverride(), ...next }
      setDeviceOverride(merged)
      persistDeviceOverride(merged)
      return
    }
    const merged = { ...syncedCache(), ...next }
    setSyncedCache(merged)
    persistSyncedCache(merged)
    setServerPrefs((current) => ({ ...current, ...next }))
    flush()
    if (!syncUnsupported && user()?.uid) mutation.mutate(next)
  }

  return {
    organize: explicitView,
    sort: () => effective().sort,
    deviceOnly: () => deviceOverride() !== null,
    setOrganize: (organize) => setExplicitView(organize),
    setSort: (sort) => write({ sort }),
    setDeviceOnly: (on) => {
      if (on) {
        // Snapshot what is on screen so turning the pin on changes nothing but
        // where the value comes from.
        const snapshot = effective()
        setDeviceOverride(snapshot)
        persistDeviceOverride(snapshot)
        return
      }
      setDeviceOverride(null)
      persistDeviceOverride(null)
    },
    manualOrder: (list) => manualOrders()[list] ?? [],
    seedManualOrder: (list, ids) => {
      if (ids.length === 0) return
      const current = manualOrders()[list]
      if (current && current.length > 0) return
      const uid = user()?.uid
      const kgID = activeKgID()
      const next = { ...manualOrders(), [list]: [...ids] }
      setManualOrders(next)
      if (uid && kgID !== undefined) persistManualOrder(uid, kgID, next)
    },
    moveInManualOrder: (list, ids, id, toIndex) => {
      const uid = user()?.uid
      const kgID = activeKgID()
      const next = {
        ...manualOrders(),
        [list]: mergeVisibleManualOrder(
          manualOrders()[list] ?? [],
          moveManualId(ids, id, toIndex)
        ),
      }
      setManualOrders(next)
      if (uid && kgID !== undefined) persistManualOrder(uid, kgID, next)
    },
  }
}

/** Test seam: clears the module state between cases. */
export function resetChatsSidebarPrefsForTests(): void {
  setExplicitView("by-agent")
  setDeviceOverride(null)
  setSyncedCache({})
  setServerPrefs(undefined)
  setManualScope("")
  setManualOrders({})
  syncUnsupported = false
}
