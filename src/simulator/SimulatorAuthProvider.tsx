/**
 * Simulator-mode AuthProvider and useAuth hook.
 * Replaces @/hooks/useAuth via Vite resolve alias.
 * Provides the exact same AuthContextType interface with a fake user.
 */

import { Accessor, createContext, createSignal, useContext } from "solid-js"
import type { DittoAccountSession } from "@/lib/firebase"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { activateSimulatorChatAccount } from "./mockChatState"
import { simulatorScenario } from "./simulatorScenario"
import { DUAL_LARGE_ACCOUNT_SCENARIO } from "./scenarios/largeAccount"
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
  SIMULATOR_SECOND_USER_ID,
  setActiveSimulatorUserID,
} from "./simulatorConfig"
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
  const dual = simulatorScenario() === DUAL_LARGE_ACCOUNT_SCENARIO
  const [activeID, setActiveID] = createSignal("default")
  const [version, setVersion] = createSignal(0)
  const secondUser = {
    ...fakeUser,
    uid: SIMULATOR_SECOND_USER_ID,
    email: "boreal@simulator.invalid",
    displayName: "Boreal Test Account",
    toJSON: () => ({
      uid: SIMULATOR_SECOND_USER_ID,
      email: "boreal@simulator.invalid",
    }),
  }
  const accountSessions: DittoAccountSession[] = [
    {
      id: "default",
      uid: SIMULATOR_USER_ID,
      email: simulatorEmail(),
      displayName: SIMULATOR_DISPLAY_NAME,
      photoURL: null,
      lastActiveAt: 0,
    },
    ...(dual
      ? [
          {
            id: "boreal",
            uid: SIMULATOR_SECOND_USER_ID,
            email: "boreal@simulator.invalid",
            displayName: "Boreal Test Account",
            photoURL: null,
            lastActiveAt: 0,
          },
        ]
      : []),
  ]

  const value: AuthContextType = {
    user: () =>
      SIMULATOR_SIGNED_OUT
        ? null
        : activeID() === "boreal"
          ? secondUser
          : fakeUser,
    isLoading: () => false,
    error: () => null,
    accountSessions: () => accountSessions,
    activeAccountID: activeID,
    accountScopedStateVersion: version,
    addAccount: async () => {},
    switchAccount: async (accountID) => {
      if (!dual || accountID === activeID()) return
      if (!accountSessions.some((account) => account.id === accountID))
        throw new Error("Unknown simulator account")
      const uid =
        accountID === "boreal" ? SIMULATOR_SECOND_USER_ID : SIMULATOR_USER_ID
      setActiveSimulatorUserID(uid)
      activateSimulatorChatAccount(uid)
      setActiveID(accountID)
      setVersion((current) => current + 1)
      setActiveGraphAlias("main")
    },
    removeAccount: async () => {},
    signOut: async () => {},
    getToken: async () => SIMULATOR_TOKEN,
  }

  return <AuthContext value={value}>{props.children}</AuthContext>
}
