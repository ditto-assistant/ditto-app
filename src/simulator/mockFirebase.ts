/**
 * Mock Firebase auth module for simulator mode.
 * Replaces @/lib/firebase via Vite resolve alias.
 * Provides the same `auth` export shape without importing Firebase SDK.
 */

import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"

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
}

export const auth = {
  currentUser: fakeUser,
  onAuthStateChanged: (callback: (user: any) => void) => {
    // Use a small delay to ensure all bundled modules have initialized
    // (setTimeout(0) can fire before TDZ-sensitive imports are ready)
    setTimeout(() => callback(fakeUser), 50)
    // Return unsubscribe function
    return () => {}
  },
  signOut: async () => {},
  languageCode: "en",
  tenantId: null,
  settings: { appVerificationDisabledForTesting: true },
  name: "[DEFAULT]",
  config: {},
  onIdTokenChanged: (callback: (user: any) => void) => {
    setTimeout(() => callback(fakeUser), 50)
    return () => {}
  },
  authStateReady: () => Promise.resolve(),
  beforeAuthStateChanged: () => () => {},
  useDeviceLanguage: () => {},
  updateCurrentUser: async () => {},
  setPersistence: async () => {},
} as any

// Mirrors lib/firebase's multi-account API: the simulator has exactly one
// fake account, so the active auth is always the mock auth above.
export function getActiveAuth() {
  return auth
}

// The simulator's single fake account always occupies the default slot, so
// credential operations comparing this before and after a re-authentication
// never see it change.
export function getActiveAccountID() {
  return "default"
}

// The simulator's single fake account is never "another" account, so the
// login screen never asks Google for its account chooser here.
export function listAccountSessions(): Array<{ id: string; uid: string }> {
  return []
}

export async function listSignedInUsers(): Promise<
  Array<{ accountID: string; user: unknown }>
> {
  return []
}

// Mirrors lib/firebase: the single fake account is the only one that restores.
export async function restoreAccountSessionUser(
  accountID: string
): Promise<unknown> {
  return accountID === "default" ? fakeUser : null
}

/**
 * The account switcher (DITTO-2482) records each signed-in account's Ditto
 * profile so it can show it while another account is active. The simulator
 * has one account and no registry, so there is nothing to record. Without
 * this export the switcher's module fails to load and the simulator never
 * boots ("does not provide an export named 'rememberAccountProfile'").
 */
export function rememberAccountProfile(_uid: string, _profile: unknown) {}
