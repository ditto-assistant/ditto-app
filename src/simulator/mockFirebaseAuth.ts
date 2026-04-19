/**
 * Mock for "firebase/auth" — stubs all exports used across the codebase.
 * Aliased via Vite resolve in simulator mode to prevent Firebase SDK from loading.
 */

// Type-only re-export for User (used by fetch.ts, useAuth.tsx)
export type User = any

// Auth functions used by Settings.tsx, Login.tsx, SubscriptionTabContent.tsx
export const getAuth = () => ({
  currentUser: null,
  onAuthStateChanged: (cb: any) => {
    cb(null)
    return () => {}
  },
  signOut: async () => {},
})

export const deleteUser = async () => {}
export const signInWithPopup = async () => ({ user: null })
export const signInWithRedirect = async () => {}
export const getRedirectResult = async () => null
export const GoogleAuthProvider = class {
  addScope() {
    return this
  }
}
export const OAuthProvider = class {
  constructor(_id: string) {}
  addScope() {
    return this
  }
}
export const signInWithCredential = async () => ({ user: null })
export const browserLocalPersistence = {}
export const initializeAuth = () => getAuth()
export const linkWithCredential = async () => ({ user: null })
export const EmailAuthProvider = { credential: () => ({}) }
export const reauthenticateWithCredential = async () => ({ user: null })
export const GithubAuthProvider = class {
  addScope() {
    return this
  }
}
export const linkWithPopup = async () => ({ user: null })
export const unlink = async () => ({ user: null })
export const createUserWithEmailAndPassword = async () => ({ user: null })
export const signInWithEmailAndPassword = async () => ({ user: null })
export const sendEmailVerification = async () => {}
export const sendPasswordResetEmail = async () => {}
export type AuthProvider = any
export type OAuthCredential = any
