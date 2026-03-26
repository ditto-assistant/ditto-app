/**
 * Simulator-mode AuthProvider and useAuth hook.
 * Replaces @/hooks/useAuth via Vite resolve alias.
 * Provides the exact same AuthContextType interface with a fake user.
 */

import { Accessor, createContext, JSX, useContext } from "solid-js"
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

interface AuthProviderProps {
  children: JSX.Element
}

export const AuthProvider = (props: AuthProviderProps) => {
  const value: AuthContextType = {
    user: () => fakeUser,
    isLoading: () => false,
    error: () => null,
    signOut: async () => {},
    getToken: async () => SIMULATOR_TOKEN,
  }

  return (
    <AuthContext.Provider value={value}>{props.children}</AuthContext.Provider>
  )
}
