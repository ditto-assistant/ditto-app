/**
 * Simulator-mode AuthProvider and useAuth hook.
 * Replaces @/hooks/useAuth via Vite resolve alias.
 * Provides the exact same AuthContextType interface with a fake user.
 */

import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"

// Minimal fake user object matching Firebase User interface
const fakeUser = {
  uid: SIMULATOR_USER_ID,
  email: SIMULATOR_EMAIL,
  emailVerified: true,
  displayName: SIMULATOR_DISPLAY_NAME,
  photoURL: null,
  isAnonymous: false,
  metadata: {},
  providerData: [],
  refreshToken: "",
  tenantId: null,
  delete: async () => {},
  getIdToken: async () => SIMULATOR_TOKEN,
  getIdTokenResult: async () => ({
    token: SIMULATOR_TOKEN,
    claims: {},
    authTime: new Date().toISOString(),
    issuedAtTime: new Date().toISOString(),
    expirationTime: new Date(Date.now() + 3600000).toISOString(),
    signInProvider: "simulator",
    signInSecondFactor: null,
  }),
  reload: async () => {},
  toJSON: () => ({ uid: SIMULATOR_USER_ID, email: SIMULATOR_EMAIL }),
} as any

let simulatorUser: any | null = fakeUser
let simulatorSignOutCount = 0
let setActiveSimulatorUser: ((user: any | null) => void) | undefined

type AuthContextType = {
  user: Accessor<any>
  isLoading: Accessor<boolean>
  error: Accessor<Error | null>
  signOut: () => Promise<void>
  getToken: () => Promise<string | undefined>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}

export function getSimulatorAuthSmokeState() {
  return {
    isSignedOut: simulatorUser === null,
    signOutCount: simulatorSignOutCount,
  }
}

export async function signOutSimulatorAuthForSmoke() {
  simulatorSignOutCount += 1
  simulatorUser = null
  setActiveSimulatorUser?.(null)
}

interface AuthProviderProps {
  children: JSX.Element
}

export const AuthProvider = (props: AuthProviderProps) => {
  const [user, setUser] = createSignal<any | null>(simulatorUser)
  setActiveSimulatorUser = (nextUser) => {
    simulatorUser = nextUser
    setUser(nextUser)
  }
  onCleanup(() => {
    setActiveSimulatorUser = undefined
  })

  const value: AuthContextType = {
    user,
    isLoading: () => false,
    error: () => null,
    signOut: signOutSimulatorAuthForSmoke,
    getToken: async () => SIMULATOR_TOKEN,
  }

  return (
    <AuthContext.Provider value={value}>{props.children}</AuthContext.Provider>
  )
}
