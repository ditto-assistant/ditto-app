/**
 * Simulator-mode AuthProvider and useAuth hook.
 * Replaces @/hooks/useAuth via Vite resolve alias.
 * Provides the exact same AuthContextType interface with a fake user.
 */

import { setGenUIDraftAccount } from "@/lib/genUIDrafts"
import {
  Accessor,
  createContext,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"
import type { DittoAccountSession } from "@/lib/firebase"
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"
import {
  onSimulatorAuthChange,
  simulatorSignedIn,
  simulatorSignOut,
} from "./simulatorAuthSession"
import { simulatorSecondaryAccounts } from "./simulatorAccounts"
import type { JSX } from "@solidjs/web"

const simulatorEmail = () => {
  if (typeof window === "undefined") return SIMULATOR_EMAIL
  return localStorage.getItem("ditto-simulator-email") || SIMULATOR_EMAIL
}

// `?signedOut=1` drives the simulator as an anonymous visitor, so the login
// and signup screens can be exercised in the harness.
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
  isCurrentPrincipal: () => boolean
  addAccount: () => Promise<void>
  switchAccount: (accountID: string) => Promise<void>
  removeAccount: (accountID: string) => Promise<void>
  signOut: () => Promise<void>
  getToken: () => Promise<string | undefined>
  refreshUser: () => void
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
  // `?simAccounts=1` signs two more accounts in on this "device"
  // (simulatorAccounts.ts) for flows that act as two accounts at once.
  // Removing one takes it off the switcher; the simulator account itself
  // stays, because the simulator has only one user it can be.
  const [accountSessions, setAccountSessions] = createSignal<
    DittoAccountSession[]
  >([
    {
      id: "default",
      uid: SIMULATOR_USER_ID,
      email: simulatorEmail(),
      displayName: SIMULATOR_DISPLAY_NAME,
      photoURL: null,
      lastActiveAt: 0,
    },
    ...simulatorSecondaryAccounts().map((account, index) => ({
      id: account.id,
      uid: account.uid,
      email: account.email,
      displayName: account.displayName,
      photoURL: null,
      lastActiveAt: index + 1,
    })),
  ])

  // `?simSignedOut=1` starts signed out and signs in from the Login screen
  // (simulatorAuthSession.ts), so the sign-in → first load path runs.
  const [signedIn, setSignedIn] = createSignal(simulatorSignedIn())
  const nameDrafts = (on: boolean) =>
    setGenUIDraftAccount(on && !SIMULATOR_SIGNED_OUT ? SIMULATOR_USER_ID : "")
  nameDrafts(simulatorSignedIn())
  onCleanup(
    onSimulatorAuthChange((on) => {
      setSignedIn(on)
      nameDrafts(on)
    })
  )

  const value: AuthContextType = {
    user: () => (SIMULATOR_SIGNED_OUT || !signedIn() ? null : fakeUser),
    isLoading: () => false,
    error: () => null,
    accountSessions,
    activeAccountID: () => "default",
    accountScopedStateVersion: () => 0,
    isCurrentPrincipal: () => true,
    addAccount: async () => {},
    switchAccount: async () => {},
    removeAccount: async (accountID: string) => {
      if (accountID === "default") return
      setAccountSessions((sessions) =>
        sessions.filter((session) => session.id !== accountID)
      )
    },
    signOut: async () => simulatorSignOut(),
    // No token while signed out, as with a real signed-out session.
    getToken: async () =>
      SIMULATOR_SIGNED_OUT || !signedIn() ? undefined : SIMULATOR_TOKEN,
    refreshUser: () => {},
  }

  return <AuthContext value={value}>{props.children}</AuthContext>
}
