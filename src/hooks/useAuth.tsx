import { User } from "firebase/auth"
import {
  Accessor,
  createContext,
  createResource,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { auth } from "../lib/firebase"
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

/**
 * Access the authentication token.
 */
export const useAuthToken = () => {
  const { user, getToken } = useAuth()
  const [token] = createResource(user, async (u) => {
    if (!u) return undefined
    return getToken()
  })
  return token
}

interface AuthProviderProps {
  children: JSX.Element
}

export const AuthProvider = (props: AuthProviderProps) => {
  const [user, setUser] = createSignal<User | null>(null)
  const [isLoading, setIsLoading] = createSignal(true)
  const [error, setError] = createSignal<Error | null>(null)

  // Performance timing
  const authProviderStart = performance.now()
  console.log(`[PERF] AuthProvider mounting...`)

  // Subscribe to auth state changes
  const unsubscribe = auth.onAuthStateChanged(
    (firebaseUser) => {
      console.log(
        `[PERF] onAuthStateChanged fired: ${(performance.now() - authProviderStart).toFixed(1)}ms`,
        firebaseUser ? "user present" : "no user"
      )
      setUser(firebaseUser)
      setIsLoading(false)
      if (firebaseUser?.photoURL) {
        preloadAvatar(firebaseUser.photoURL)
      }
    },
    (err) => {
      console.log(
        `[PERF] onAuthStateChanged error: ${(performance.now() - authProviderStart).toFixed(1)}ms`
      )
      setError(err as Error)
      setIsLoading(false)
    }
  )

  onCleanup(() => unsubscribe())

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
