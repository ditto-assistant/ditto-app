import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import { User } from "firebase/auth"
import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { auth } from "../lib/firebase"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "../lib/apiBase"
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
  signOut: () => Promise<void>
  getToken: () => Promise<string | undefined>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)
const LOGOUT_STORAGE_KEYS_TO_PRESERVE = [
  "hasSeenTOS",
  DEV_API_BASE_LOCAL_STORAGE_KEY,
]

function clearLogoutStorage() {
  const preserved: Record<string, string> = {}
  for (const key of LOGOUT_STORAGE_KEYS_TO_PRESERVE) {
    const value = localStorage.getItem(key)
    if (value !== null) preserved[key] = value
  }

  localStorage.clear()

  for (const [key, value] of Object.entries(preserved)) {
    localStorage.setItem(key, value)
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
  const initialUser = auth.currentUser
  const [user, setUser] = createSignal<User | null>(initialUser)
  const [isLoading, setIsLoading] = createSignal(!initialUser)
  const [error, setError] = createSignal<Error | null>(null)

  // Subscribe to auth state changes
  const unsubscribe = auth.onAuthStateChanged(
    (firebaseUser) => {
      setUser(firebaseUser)
      setIsLoading(false)
      if (firebaseUser) {
        if (firebaseUser.photoURL) {
          preloadAvatar(firebaseUser.photoURL)
        }
        // Prefetch modal queries after auth ready
        prefetchQueries(firebaseUser.uid)
      }
    },
    (err) => {
      setError(err as Error)
      setIsLoading(false)
    }
  )

  createEffect(() => {
    const currentUser = user()
    if (!currentUser) return

    initRevenueCatPurchases(currentUser.uid, currentUser.email).catch((err) => {
      console.warn("[RevenueCat] Unable to initialize purchases", err)
    })
  })

  onCleanup(() => unsubscribe())

  const signOut = async () => {
    clearLogoutStorage()

    if (Capacitor.isNativePlatform()) {
      await logOutRevenueCatPurchases()
      await FirebaseAuthentication.signOut().catch((err) => {
        console.error("Error signing out native Firebase session:", err)
      })
    }

    await auth.signOut()
    clearQueryCaches()
    setUser(null)
    // Reset the Memories KG selection so an app-KG alias from the previous
    // session can't carry into the next user's session (wrong ?kg= / data).
    setActiveGraphAlias("main")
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
    signOut,
    getToken,
  }

  return (
    <AuthContext.Provider value={value}>{props.children}</AuthContext.Provider>
  )
}
