import { createEffect } from "solid-js"
import { FLAG_X_LOCAL_CONNECTED_ACCOUNTS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { xLocalAuthClient, xLocalConnectedAccountHints } from "@/lib/xLocalAuth"
import {
  clearXLocalChatAccounts,
  publishXLocalChatAccounts,
  setXLocalChatAccountsOwner,
  xLocalChatAccountsRevision,
} from "./xLocalChatAccounts"

/**
 * Keeps xLocalChatAccounts current for the signed-in Ditto account while
 * FLAG_X_LOCAL_CONNECTED_ACCOUNTS is on: reads Desktop's X status when the
 * flag or account changes and whenever the window regains focus (a connect or
 * disconnect in Settings also publishes directly, see XLocalAuthPanel).
 * Renders nothing.
 */
export default function XLocalChatAccountsController() {
  const auth = useAuth()
  const enabled = useFeature(FLAG_X_LOCAL_CONNECTED_ACCOUNTS)
  createEffect(
    () => [enabled(), auth.user()?.uid ?? ""] as const,
    ([on, uid]) => {
      if (!on || !uid || !xLocalAuthClient.isDesktopSupported()) {
        setXLocalChatAccountsOwner(undefined)
        clearXLocalChatAccounts()
        return
      }
      setXLocalChatAccountsOwner(uid)
      let disposed = false
      let latestRead = 0
      const refresh = () => {
        const read = ++latestRead
        const startedAt = xLocalChatAccountsRevision()
        void xLocalAuthClient.status().then((res) => {
          // An account switch or sign-out while the bridge answered must not
          // publish the previous account's reading.
          if (disposed || auth.user()?.uid !== uid) return
          // Nor may a reading older than a later read, or than a Settings
          // connect or disconnect published while this one was in flight.
          if (read !== latestRead || xLocalChatAccountsRevision() !== startedAt)
            return
          // A failed read is not "disconnected": keep what was published.
          if (!res.ok) return
          publishXLocalChatAccounts(uid, xLocalConnectedAccountHints(res.value))
        })
      }
      refresh()
      const onFocus = () => refresh()
      window.addEventListener("focus", onFocus)
      return () => {
        disposed = true
        window.removeEventListener("focus", onFocus)
        setXLocalChatAccountsOwner(undefined)
        clearXLocalChatAccounts(uid)
      }
    }
  )
  return null
}
