/**
 * Simulator-mode AuthProvider and useAuth hook.
 * Replaces @/hooks/useAuth via Vite resolve alias.
 * Provides the exact same AuthContextType interface with a fake user.
 */

import { Accessor, createContext, JSX, useContext } from "solid-js"
import type { DittoAccountSession } from "@/lib/firebase"
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"

const simulatorEmail = () => {
  if (typeof window === "undefined") return SIMULATOR_EMAIL
  return localStorage.getItem("ditto-simulator-email") || SIMULATOR_EMAIL
}

// `?signedOut=1` drives the simulator as an anonymous visitor. The V2 pre-auth
// waitlist is the default screen now and only renders with no session, so
// without this there is no way to exercise the door in the harness.
//
// Captured ONCE at module load: the router rewrites the URL during startup, so
// a lazy read of the query string finds it already gone.
const SIMULATOR_SIGNED_OUT = (() => {
  if (typeof window === "undefined") return false
  try {
    return new URLSearchParams(window.location.search).get("signedOut") === "1"
  } catch {
    return false
  }
})()

// Minimal fake user object matching Firebase User interface
const fakeUser = {
  uid: SIMULATOR_USER_ID,
  get email() {
    return simulatorEmail()
  },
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
  toJSON: () => ({ uid: SIMULATOR_USER_ID, email: simulatorEmail() }),
} as any

type AuthContextType = {
  user: Accessor<any>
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
  const accountSessions: DittoAccountSession[] = [
    {
      id: "default",
      uid: SIMULATOR_USER_ID,
      email: simulatorEmail(),
      displayName: SIMULATOR_DISPLAY_NAME,
      photoURL: null,
      lastActiveAt: 0,
    },
  ]

  const value: AuthContextType = {
    user: () => (SIMULATOR_SIGNED_OUT ? null : fakeUser),
    isLoading: () => false,
    error: () => null,
    accountSessions: () => accountSessions,
    activeAccountID: () => "default",
    accountScopedStateVersion: () => 0,
    addAccount: async () => {},
    switchAccount: async () => {},
    removeAccount: async () => {},
    signOut: async () => {},
    getToken: async () => SIMULATOR_TOKEN,
  }

  return (
    <AuthContext.Provider value={value}>{props.children}</AuthContext.Provider>
  )
}
