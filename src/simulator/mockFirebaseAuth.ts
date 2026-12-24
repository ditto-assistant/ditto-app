/**
 * Mock for "firebase/auth" — stubs all exports used across the codebase.
 * Aliased via Vite resolve in simulator mode to prevent Firebase SDK from loading.
 */

import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"
import {
  onSimulatorAuthChange,
  simulatorSignedIn,
  simulatorSignIn,
  simulatorSignOut,
} from "./simulatorAuthSession"

// Type-only re-export for User (used by fetch.ts, useAuth.tsx)
export type User = any

const simulatorEmail = () => {
  if (typeof window === "undefined") return SIMULATOR_EMAIL
  return localStorage.getItem("ditto-simulator-email") || SIMULATOR_EMAIL
}

const simulatorProviders = () => {
  const fallback = [{ providerId: "password", email: simulatorEmail() }]
  if (typeof window === "undefined") return fallback
  const raw = localStorage.getItem("ditto-simulator-providers")
  if (!raw) return fallback
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .map((providerId) => ({ providerId, email: simulatorEmail() }))
}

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
  get providerData() {
    return simulatorProviders()
  },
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
}

const currentFakeUser = () => (simulatorSignedIn() ? fakeUser : null)

const notifyAuthState = (cb: (user: any) => void) => {
  const timer = setTimeout(() => cb(currentFakeUser()), 50)
  const unsubscribe = onSimulatorAuthChange(() => cb(currentFakeUser()))
  return () => {
    clearTimeout(timer)
    unsubscribe()
  }
}

/** Any sign-in call signs the fake user in (`?simSignedOut=1`). */
const signIn = async () => {
  simulatorSignIn()
  return { user: fakeUser }
}

// Auth functions used by Settings.tsx, Login.tsx, SubscriptionTabContent.tsx
export const getAuth = () => ({
  get currentUser() {
    return currentFakeUser()
  },
  onAuthStateChanged: notifyAuthState,
  onIdTokenChanged: notifyAuthState,
  tenantId: null,
  languageCode: null,
  signOut: async () => simulatorSignOut(),
})

export const deleteUser = async () => {}
export const signInWithPopup = signIn
export const signInWithRedirect = async () => {}
export const getRedirectResult = async () => null
export const GoogleAuthProvider = class {
  static credentialFromResult() {
    return null
  }
  static credential() {
    return {}
  }
  addScope() {
    return this
  }
  setCustomParameters() {
    return this
  }
}
export const OAuthProvider = class {
  constructor(_id: string) {}
  static credentialFromResult() {
    return null
  }
  addScope() {
    return this
  }
  setCustomParameters() {
    return this
  }
}
export const signInWithCredential = signIn
export const browserLocalPersistence = {}
export const browserSessionPersistence = {}
export const inMemoryPersistence = {}
export const indexedDBLocalPersistence = {}
// DesktopSignInHandoff passes this to initializeAuth for popup sign-in.
export const browserPopupRedirectResolver = {}
export const initializeAuth = () => getAuth()
export const linkWithCredential = async () => ({ user: fakeUser })
export const EmailAuthProvider = {
  credential: () => ({}),
  credentialWithLink: () => ({}),
}
export const reauthenticateWithCredential = async () => ({ user: fakeUser })
export const reauthenticateWithPopup = async () => ({ user: fakeUser })
export const GithubAuthProvider = class {
  static credentialFromResult() {
    return null
  }
  addScope() {
    return this
  }
}
export const FacebookAuthProvider = class {
  static credentialFromResult() {
    return null
  }
  addScope() {
    return this
  }
}
export const TwitterAuthProvider = class {
  static credentialFromResult() {
    return null
  }
  addScope() {
    return this
  }
}
export const PhoneAuthProvider = class {
  static credential() {
    return {}
  }
}
export class OAuthCredential {}
export const RecaptchaVerifier = class {}
export const linkWithPopup = async () => ({ user: fakeUser })
export const linkWithRedirect = async () => {}
export const linkWithPhoneNumber = async () => ({
  verificationId: "sim-verification",
  confirm: signIn,
})
export const unlink = async () => ({ user: fakeUser })
export const createUserWithEmailAndPassword = signIn
export const signInWithEmailAndPassword = signIn
export const signInAnonymously = signIn
export const signInWithCustomToken = signIn
export const signInWithEmailLink = signIn
export const signInWithPhoneNumber = async () => ({
  verificationId: "sim-verification",
  confirm: signIn,
})
export const sendEmailVerification = async () => {}
export const sendPasswordResetEmail = async () => {}
export const sendSignInLinkToEmail = async () => {}
export const applyActionCode = async () => {}
export const checkActionCode = async () => ({
  operation: "RECOVER_EMAIL",
  data: { email: simulatorEmail() },
})
export const confirmPasswordReset = async () => {}
export const verifyPasswordResetCode = async () => simulatorEmail()
export const connectAuthEmulator = () => {}
export const fetchSignInMethodsForEmail = async () => []
export const getAdditionalUserInfo = () => null
export const isSignInWithEmailLink = () => false
export const reload = async () => {}
export const revokeAccessToken = async () => {}
export const setPersistence = async () => {}
export const updateEmail = async () => {}
export const updatePassword = async () => {}
export const updateProfile = async () => {}
export const verifyBeforeUpdateEmail = async () => {}
export type AuthProvider = any
