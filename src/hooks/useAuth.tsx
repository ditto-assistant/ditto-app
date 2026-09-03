import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import { Auth, User } from "firebase/auth"
import {
  Accessor,
  batch,
  createContext,
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import {
  beginAddAccountSession,
  getActiveAccountID,
  getActiveAuth,
  listAccountSessions,
  onAccountSessionsChanged,
  onActiveAuthChanged,
  removeAccountSession,
  setActiveAccountSession,
  syncActiveAccountSession,
} from "../lib/firebase"
import type { DittoAccountSession } from "../lib/firebase"
import {
  ACCOUNT_SESSIONS_STORAGE_KEY,
  ACTIVE_ACCOUNT_STORAGE_KEY,
} from "../lib/authStorageKeys"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "../lib/apiBase"
import {
  clearFirstPartySession,
  syncFirstPartySession,
} from "../lib/firstPartySession"
import { prefetchQueries } from "../lib/prefetchQueries"
import { clearQueryCaches } from "../lib/queryClient"
import {
  initRevenueCatPurchases,
  logOutRevenueCatPurchases,
} from "../lib/revenueCatPurchases"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { preloadAvatar } from "./useUserAvatar"

type AuthContextType = {
  user: Accessor<User | null>
  isLoading: Accessor<boolean>
  error: Accessor<Error | null>
  accountSessions: Accessor<DittoAccountSession[]>
  activeAccountID: Accessor<string>
  accountScopedStateVersion: Accessor<number>
  addAccount: () => Promise<void>
  switchAccount: (accountID: string) => Promise<void>
  removeAccount: (accountID: string) => Promise<void>
  signOut: () => Promise<void>
  getToken: () => Promise<string | undefined>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)
const LOGOUT_STORAGE_KEYS_TO_PRESERVE = [
  "hasSeenTOS",
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  ACCOUNT_SESSIONS_STORAGE_KEY,
  ACTIVE_ACCOUNT_STORAGE_KEY,
]

function shouldPreserveLogoutStorageKey(key: string) {
  return (
    LOGOUT_STORAGE_KEYS_TO_PRESERVE.includes(key) ||
    key.startsWith("firebase:") ||
    key.startsWith("ditto.auth.")
  )
}

function clearLogoutStorage() {
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key) keys.push(key)
  }

  for (const key of keys) {
    if (!shouldPreserveLogoutStorageKey(key)) {
      localStorage.removeItem(key)
    }
  }
}

/**
 * Access the authentication state.
 */
export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}

interface AuthProviderProps {
  children: JSX.Element
}

export const AuthProvider = (props: AuthProviderProps) => {
  const initialAuth = getActiveAuth()
  const initialUser = initialAuth.currentUser
  const [user, setUser] = createSignal<User | null>(initialUser)
  const [isLoading, setIsLoading] = createSignal(!initialUser)
  const [error, setError] = createSignal<Error | null>(null)
  const [accountSessions, setAccountSessions] = createSignal<
    DittoAccountSession[]
  >(listAccountSessions())
  const [activeAccountID, setActiveAccountID] =
    createSignal(getActiveAccountID())
  const [accountScopedStateVersion, setAccountScopedStateVersion] =
    createSignal(0)

  let unsubscribeAuth: (() => void) | undefined
  let authSubscriptionVersion = 0

  const subscribeToAuth = (nextAuth: Auth) => {
    const subscribedAccountID = getActiveAccountID()
    const subscriptionVersion = authSubscriptionVersion + 1
    authSubscriptionVersion = subscriptionVersion
    unsubscribeAuth?.()
    batch(() => {
      setActiveAccountID(subscribedAccountID)
      setUser(nextAuth.currentUser)
      setIsLoading(!nextAuth.currentUser)
      setError(null)
    })

    unsubscribeAuth = nextAuth.onAuthStateChanged(
      (firebaseUser) => {
        if (subscriptionVersion !== authSubscriptionVersion) return
        batch(() => {
          setUser(firebaseUser)
          setIsLoading(false)
        })
        if (firebaseUser) {
          syncActiveAccountSession(firebaseUser, subscribedAccountID)
          if (firebaseUser.photoURL) {
            preloadAvatar(firebaseUser.photoURL)
          }
          // Prefetch modal queries after auth ready
          prefetchQueries(firebaseUser.uid)
          if (!Capacitor.isNativePlatform()) {
            void syncFirstPartySession(firebaseUser).catch((err) => {
              console.warn("Unable to refresh shared HeyDitto session:", err)
            })
          }
        }
      },
      (err) => {
        if (subscriptionVersion !== authSubscriptionVersion) return
        batch(() => {
          setError(err as Error)
          setIsLoading(false)
        })
      }
    )
  }

  subscribeToAuth(initialAuth)

  const unsubscribeActiveAuth = onActiveAuthChanged((nextAuth) => {
    subscribeToAuth(nextAuth)
  })

  const unsubscribeAccountSessions = onAccountSessionsChanged((accounts) => {
    setAccountSessions(accounts)
  })

  createEffect(() => {
    const currentUser = user()
    if (!currentUser) return

    initRevenueCatPurchases(currentUser.uid, currentUser.email).catch((err) => {
      console.warn("[RevenueCat] Unable to initialize purchases", err)
    })
  })

  onCleanup(() => {
    unsubscribeAuth?.()
    unsubscribeActiveAuth()
    unsubscribeAccountSessions()
  })

  const resetAccountScopedState = () => {
    setAccountScopedStateVersion((version) => version + 1)
    // Reset the Memories KG selection so an app-KG alias from the previous
    // session can't carry into the next user's session (wrong ?kg= / data).
    setActiveGraphAlias("main")
  }

  const clearQueryCachesIfFullySignedOut = () => {
    if (listAccountSessions().length > 0) return
    if (getActiveAuth().currentUser) return
    clearQueryCaches()
  }

  const refreshSharedBrowserSession = async () => {
    if (Capacitor.isNativePlatform()) return
    const nextUser = getActiveAuth().currentUser
    const sessionUpdate = nextUser
      ? syncFirstPartySession(nextUser)
      : clearFirstPartySession()
    await sessionUpdate
  }

  const resetNativeAuthSession = async (action: string) => {
    if (!Capacitor.isNativePlatform()) return

    await FirebaseAuthentication.signOut().catch((err) => {
      console.error(`Error signing out native Firebase session ${action}:`, err)
    })
  }

  const logOutNativePurchases = async (action: string) => {
    if (!Capacitor.isNativePlatform()) return

    await logOutRevenueCatPurchases().catch((err) => {
      console.warn(`[RevenueCat] Unable to log out ${action}`, err)
    })
  }

  const addAccount = async () => {
    await logOutNativePurchases("before adding account")
    // iOS/Android use a singleton Capacitor FirebaseAuthentication bridge.
    // The signed-in Ditto sessions live in named JS Firebase Auth instances, so
    // reset only the native bridge before starting another provider flow.
    await resetNativeAuthSession("before adding account")
    beginAddAccountSession()
    resetAccountScopedState()
  }

  const switchAccount = async (accountID: string) => {
    if (accountID === activeAccountID()) return
    await logOutNativePurchases("before account switch")
    await resetNativeAuthSession("before account switch")
    setActiveAccountSession(accountID)
    // Do not let callers open a sibling console until the shared cookie
    // represents the newly active account.
    await refreshSharedBrowserSession()
    resetAccountScopedState()
  }

  const removeAccount = async (accountID: string) => {
    const removingActiveAccount = accountID === activeAccountID()
    if (removingActiveAccount) {
      await logOutNativePurchases("while removing account")
    }
    await resetNativeAuthSession("while removing account")
    if (removingActiveAccount) {
      resetAccountScopedState()
    }
    await removeAccountSession(accountID)
    await refreshSharedBrowserSession()
    if (!removingActiveAccount) {
      resetAccountScopedState()
    }
  }

  const signOut = async () => {
    clearLogoutStorage()
    const accountID = activeAccountID()

    if (Capacitor.isNativePlatform()) {
      await logOutRevenueCatPurchases()
      await resetNativeAuthSession("during sign out")
    }

    await removeAccountSession(accountID)

    await refreshSharedBrowserSession()
    resetAccountScopedState()
    clearQueryCachesIfFullySignedOut()
  }

  const getToken = async (): Promise<string | undefined> => {
    const currentUser = user()
    if (!currentUser) return undefined
    return currentUser.getIdToken()
  }

  const value: AuthContextType = {
    user,
    isLoading,
    error,
    accountSessions,
    activeAccountID,
    accountScopedStateVersion,
    addAccount,
    switchAccount,
    removeAccount,
    signOut,
    getToken,
  }

  return (
    <AuthContext.Provider value={value}>{props.children}</AuthContext.Provider>
  )
}
