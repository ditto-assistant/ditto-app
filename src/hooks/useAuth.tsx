import { User } from "firebase/auth"
import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { auth } from "../lib/firebase"
import { prefetchQueries } from "../lib/prefetchQueries"
import { preloadAvatar } from "./useUserAvatar"

type AuthContextType = {
  user: Accessor<User | null>
  isLoading: Accessor<boolean>
  error: Accessor<Error | null>
  signOut: () => Promise<void>
  getToken: () => Promise<string | undefined>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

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
  const [user, setUser] = createSignal<User | null>(null)
  const [isLoading, setIsLoading] = createSignal(true)
  const [error, setError] = createSignal<Error | null>(null)

  // Safety timeout: if onAuthStateChanged hasn't fired within 8 seconds
  // (e.g. IndexedDB hangs silently in WKWebView — firebase-js-sdk#5798),
  // treat as signed out so the login screen is shown instead of hanging forever.
  const timeoutId = setTimeout(() => {
    if (isLoading()) {
      console.warn("[Auth] onAuthStateChanged timeout after 8s — treating as signed out")
      setIsLoading(false)
    }
  }, 8000)

  // Subscribe to auth state changes
  const unsubscribe = auth.onAuthStateChanged(
    (firebaseUser) => {
      clearTimeout(timeoutId)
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
      clearTimeout(timeoutId)
      setError(err as Error)
      setIsLoading(false)
    }
  )

  onCleanup(() => {
    clearTimeout(timeoutId)
    unsubscribe()
  })

  const signOut = async () => {
    await auth.signOut()
    setUser(null)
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
