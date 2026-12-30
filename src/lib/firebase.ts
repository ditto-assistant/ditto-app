import { Capacitor } from "@capacitor/core"
import { getApps, initializeApp } from "firebase/app"
import type { FirebaseApp } from "firebase/app"
import {
  Auth,
  browserLocalPersistence,
  getAuth,
  initializeAuth,
  signInWithCustomToken,
  User,
} from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"
import {
  ACCOUNT_SESSIONS_STORAGE_KEY,
  ACTIVE_ACCOUNT_STORAGE_KEY,
} from "@/lib/authStorageKeys"
import { restoreSessionInstantly } from "@/lib/instantAuthRestore"
import { makePopupOriginValidationRetryable } from "@/lib/popupOriginValidation"

export const DEFAULT_ACCOUNT_ID = "default"
export { ACCOUNT_SESSIONS_STORAGE_KEY, ACTIVE_ACCOUNT_STORAGE_KEY }

export interface DittoAccountSession {
  id: string
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  lastActiveAt: number
  /**
   * The Ditto profile's handle, display name and avatar, recorded while this
   * account was active (DITTO-2482). Firebase's own fields often lack them —
   * email/password accounts have no displayName or photo — and an inactive
   * account's profile cannot be fetched without switching to it, so the
   * account switcher reads them from here.
   */
  profile?: DittoAccountProfile
}

export interface DittoAccountProfile {
  name: string | null
  handle: string | null
  avatarURL: string | null
}

function readAccountProfile(value: unknown): DittoAccountProfile | undefined {
  if (!value || typeof value !== "object") return undefined
  const candidate = value as Partial<Record<keyof DittoAccountProfile, unknown>>
  const text = (field: unknown) =>
    typeof field === "string" && field.trim() ? field : null
  const profile = {
    name: text(candidate.name),
    handle: text(candidate.handle),
    avatarURL: text(candidate.avatarURL),
  }
  return profile.name || profile.handle || profile.avatarURL
    ? profile
    : undefined
}

type ActiveAuthListener = (nextAuth: Auth) => void
type AccountSessionsListener = (accounts: DittoAccountSession[]) => void

const activeAuthListeners = new Set<ActiveAuthListener>()
const accountSessionsListeners = new Set<AccountSessionsListener>()

function safeLocalStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeLocalStorageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage may be unavailable in private browsing or restricted webviews.
  }
}

function safeLocalStorageRemove(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable in private browsing or restricted webviews.
  }
}

function readAccountSessions(): DittoAccountSession[] {
  const raw = safeLocalStorageGet(ACCOUNT_SESSIONS_STORAGE_KEY)
  if (!raw) return []

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []

    return parsed
      .filter((account): account is DittoAccountSession => {
        if (!account || typeof account !== "object") return false
        const candidate = account as Partial<DittoAccountSession>
        return (
          typeof candidate.id === "string" &&
          typeof candidate.uid === "string" &&
          typeof candidate.lastActiveAt === "number"
        )
      })
      .map((account) => ({
        id: account.id,
        uid: account.uid,
        email: account.email ?? null,
        displayName: account.displayName ?? null,
        photoURL: account.photoURL ?? null,
        lastActiveAt: account.lastActiveAt,
        profile: readAccountProfile(account.profile),
      }))
  } catch {
    return []
  }
}

function persistAccountSessions() {
  safeLocalStorageSet(
    ACCOUNT_SESSIONS_STORAGE_KEY,
    JSON.stringify(accountSessions)
  )
}

function notifyAccountSessionsChanged() {
  const accounts = listAccountSessions()
  accountSessionsListeners.forEach((listener) => listener(accounts))
}

function notifyActiveAuthChanged() {
  activeAuthListeners.forEach((listener) => listener(auth))
}

function sortAccountSessions(accounts: DittoAccountSession[]) {
  return [...accounts].sort((left, right) => {
    if (left.id === activeAccountID) return -1
    if (right.id === activeAccountID) return 1
    return right.lastActiveAt - left.lastActiveAt
  })
}

function dedupeAccountSessions(accounts: DittoAccountSession[]) {
  const byUserID = new Map<string, DittoAccountSession>()

  for (const account of accounts) {
    const key = account.uid || account.id
    const existing = byUserID.get(key)
    if (
      !existing ||
      account.id === activeAccountID ||
      (existing.id !== activeAccountID &&
        account.lastActiveAt > existing.lastActiveAt)
    ) {
      byUserID.set(key, account)
    }
  }

  return sortAccountSessions([...byUserID.values()])
}

function getOrCreateFirebaseApp(accountID: string): FirebaseApp {
  if (accountID === DEFAULT_ACCOUNT_ID) {
    const existingDefault = getApps().find((app) => app.name === "[DEFAULT]")
    return existingDefault ?? initializeApp(firebaseConfig)
  }

  const existing = getApps().find((app) => app.name === accountID)
  return existing ?? initializeApp(firebaseConfig, accountID)
}

function getOrCreateAuthForAccount(accountID: string): Auth {
  const app = getOrCreateFirebaseApp(accountID)

  if (!Capacitor.isNativePlatform()) {
    const webAuth = getAuth(app)
    if (import.meta.env.MODE !== "chrome-extension") {
      makePopupOriginValidationRetryable(webAuth)
    }
    restoreSessionInstantly(webAuth)
    return webAuth
  }

  try {
    const nativeAuth = initializeAuth(app, {
      persistence: browserLocalPersistence,
    })
    restoreSessionInstantly(nativeAuth)
    return nativeAuth
  } catch {
    return getAuth(app)
  }
}

function createAccountID() {
  // Account ids name Firebase Auth instances that hold real sessions, so
  // they always come from the Web Crypto API (available in every browser and
  // WebView we ship to), never from Math.random.
  const webCrypto = globalThis.crypto
  const suffix =
    typeof webCrypto.randomUUID === "function"
      ? webCrypto.randomUUID()
      : Array.from(webCrypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, "0")
        ).join("")
  return `ditto-account-${suffix}`
}

let accountSessions = readAccountSessions()
let activeAccountID =
  safeLocalStorageGet(ACTIVE_ACCOUNT_STORAGE_KEY) || DEFAULT_ACCOUNT_ID

// On native Capacitor platforms (iOS/Android WKWebView/WebView), use
// browserLocalPersistence (localStorage) instead of the default IndexedDB.
// localStorage is synchronous and resolves immediately, so onAuthStateChanged
// fires right away rather than hanging while IndexedDB opens.
// On web, getAuth() uses the default browser persistence.
export let auth = getOrCreateAuthForAccount(activeAccountID)

export function getActiveAuth() {
  return auth
}

export function getActiveAccountID() {
  return activeAccountID
}

export function listAccountSessions() {
  return dedupeAccountSessions(accountSessions)
}

export function onActiveAuthChanged(listener: ActiveAuthListener) {
  activeAuthListeners.add(listener)
  return () => activeAuthListeners.delete(listener)
}

export function onAccountSessionsChanged(listener: AccountSessionsListener) {
  accountSessionsListeners.add(listener)
  return () => accountSessionsListeners.delete(listener)
}

export function setActiveAccountSession(accountID: string) {
  if (!accountID || accountID === activeAccountID) {
    return auth
  }

  activeAccountID = accountID
  safeLocalStorageSet(ACTIVE_ACCOUNT_STORAGE_KEY, accountID)
  auth = getOrCreateAuthForAccount(accountID)
  notifyActiveAuthChanged()
  notifyAccountSessionsChanged()
  return auth
}

export function beginAddAccountSession() {
  return setActiveAccountSession(createAccountID())
}

/** The profile already recorded for a uid, carried across re-registration. */
function rememberedProfile(uid: string): DittoAccountProfile | undefined {
  return accountSessions.find(
    (account) => account.uid === uid && account.profile
  )?.profile
}

/**
 * Records the Ditto profile identity of a signed-in account so the account
 * switcher can show it while another account is active. Only the account the
 * caller fetched the profile for is touched, matched by uid; a uid the
 * registry does not hold is ignored rather than added.
 */
export function rememberAccountProfile(
  uid: string,
  profile: DittoAccountProfile
) {
  const next = readAccountProfile(profile)
  let changed = false
  accountSessions = accountSessions.map((account) => {
    if (account.uid !== uid) return account
    const current = account.profile
    if (
      current?.name === next?.name &&
      current?.handle === next?.handle &&
      current?.avatarURL === next?.avatarURL
    )
      return account
    changed = true
    return { ...account, profile: next }
  })
  if (!changed) return
  persistAccountSessions()
  notifyAccountSessionsChanged()
}

export function syncActiveAccountSession(
  user: User,
  accountID = activeAccountID || DEFAULT_ACCOUNT_ID
) {
  const nextAccount: DittoAccountSession = {
    id: accountID,
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
    lastActiveAt: Date.now(),
    profile: rememberedProfile(user.uid),
  }

  accountSessions = [
    nextAccount,
    ...accountSessions.filter(
      (account) => account.id !== accountID && account.uid !== user.uid
    ),
  ]

  activeAccountID = accountID
  persistAccountSessions()
  safeLocalStorageSet(ACTIVE_ACCOUNT_STORAGE_KEY, accountID)
  notifyAccountSessionsChanged()
}

/**
 * Adds or refreshes an account in the registry WITHOUT making it active. Used
 * when accounts arrive from the shared browser session rather than from a
 * sign-in the user just performed in this tab.
 */
export function registerAccountSession(user: User, accountID: string) {
  const nextAccount: DittoAccountSession = {
    id: accountID,
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
    lastActiveAt: 0,
    profile: rememberedProfile(user.uid),
  }
  accountSessions = [
    ...accountSessions.filter(
      (account) => account.id !== accountID && account.uid !== user.uid
    ),
    nextAccount,
  ]
  persistAccountSessions()
  notifyAccountSessionsChanged()
  return nextAccount
}

/**
 * Signs an account into a fresh named Firebase Auth instance from a backend
 * custom token (see lib/sharedSession.requestHandoff) and registers it. The
 * active account is left unchanged; callers decide whether to switch.
 */
/**
 * Every account in the registry whose Firebase Auth instance is signed in,
 * waiting for each instance to finish restoring persisted state first.
 */
export async function listSignedInUsers(): Promise<
  Array<{ accountID: string; user: User }>
> {
  const signedIn: Array<{ accountID: string; user: User }> = []
  for (const account of dedupeAccountSessions(accountSessions)) {
    const targetAuth = getOrCreateAuthForAccount(account.id)
    try {
      await targetAuth.authStateReady()
    } catch {
      // Fall through to whatever currentUser holds.
    }
    if (targetAuth.currentUser) {
      signedIn.push({ accountID: account.id, user: targetAuth.currentUser })
    }
  }
  return signedIn
}

// Refresh failures that mean the credential itself is gone. The SDK names
// server codes it does not map by kebab-casing them, so the secure-token
// INVALID_REFRESH_TOKEN arrives as auth/invalid-refresh-token.
const ENDED_SESSION_ERROR_CODES = new Set([
  "auth/user-token-expired",
  "auth/user-disabled",
  "auth/user-not-found",
  "auth/invalid-user-token",
  "auth/invalid-refresh-token",
])

/**
 * The user a saved account's Firebase Auth instance holds once it has finished
 * restoring persisted state and its credential still refreshes. Null when that
 * session is gone even though the registry still lists the account: the
 * refresh token was revoked or expired, another tab signed it out, or the
 * browser evicted its storage.
 */
export async function restoreAccountSessionUser(
  accountID: string
): Promise<User | null> {
  const targetAuth = getOrCreateAuthForAccount(accountID)
  try {
    await targetAuth.authStateReady()
  } catch {
    // Fall through to whatever currentUser holds.
  }
  const user = targetAuth.currentUser
  if (!user) return null

  // A restored user only proves one was persisted. An instance created during
  // this page load re-validates it on startup, but one that was already
  // running does not, so force a refresh: a revoked credential reads as ended
  // instead of live.
  try {
    await user.getIdToken(true)
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code
    if (typeof code === "string" && ENDED_SESSION_ERROR_CODES.has(code)) {
      return null
    }
    // Offline, rate limited and the like say nothing about the session.
  }
  // Only the account whose credential was just checked counts as restored.
  // Compare uids: another tab can swap in a fresh User object for the same
  // account while the refresh is in flight.
  const currentUser = targetAuth.currentUser
  return currentUser?.uid === user.uid ? currentUser : null
}

export async function hydrateAccountSession(customToken: string) {
  const accountID = createAccountID()
  const targetAuth = getOrCreateAuthForAccount(accountID)
  const { user } = await signInWithCustomToken(targetAuth, customToken)
  return registerAccountSession(user, accountID)
}

export async function removeAccountSession(accountID: string) {
  const accountToRemove = accountSessions.find(
    (account) => account.id === accountID
  )
  const accountIDsToRemove = new Set(
    accountToRemove
      ? accountSessions
          .filter((account) => account.uid === accountToRemove.uid)
          .map((account) => account.id)
      : [accountID]
  )

  for (const id of accountIDsToRemove) {
    const targetAuth = getOrCreateAuthForAccount(id)
    if (targetAuth.currentUser) {
      await targetAuth.signOut()
    }
  }

  accountSessions = accountSessions.filter(
    (account) => !accountIDsToRemove.has(account.id)
  )
  persistAccountSessions()

  if (accountIDsToRemove.has(activeAccountID)) {
    // A removed principal must never be replaced by another signed-in one.
    // A fresh slot also survives reload without restoring the default account.
    const nextAccountID = createAccountID()
    activeAccountID = nextAccountID
    safeLocalStorageSet(ACTIVE_ACCOUNT_STORAGE_KEY, nextAccountID)
    auth = getOrCreateAuthForAccount(nextAccountID)
    notifyActiveAuthChanged()
  }

  notifyAccountSessionsChanged()
}

export async function removeAllAccountSessions() {
  // Include the active slot even if it has not yet reached the registry.
  const ids = new Set([
    ...accountSessions.map((account) => account.id),
    activeAccountID,
  ])
  // Attempt every slot: one failed sign-out must not leave later accounts
  // signed in, and the ones that did end must leave the registry.
  const signedOutIDs = new Set<string>()
  let failure: { error: unknown } | undefined
  for (const id of ids) {
    try {
      await getOrCreateAuthForAccount(id).signOut()
      signedOutIDs.add(id)
    } catch (error) {
      failure ??= { error }
    }
  }
  accountSessions = accountSessions.filter(
    (account) => !signedOutIDs.has(account.id)
  )
  persistAccountSessions()
  if (signedOutIDs.has(activeAccountID)) {
    activeAccountID = createAccountID()
    safeLocalStorageSet(ACTIVE_ACCOUNT_STORAGE_KEY, activeAccountID)
    auth = getOrCreateAuthForAccount(activeAccountID)
    notifyActiveAuthChanged()
  }
  notifyAccountSessionsChanged()
  if (failure) throw failure.error
}

export function clearAccountSessionRegistry() {
  accountSessions = []
  activeAccountID = DEFAULT_ACCOUNT_ID
  safeLocalStorageRemove(ACCOUNT_SESSIONS_STORAGE_KEY)
  safeLocalStorageSet(ACTIVE_ACCOUNT_STORAGE_KEY, DEFAULT_ACCOUNT_ID)
  auth = getOrCreateAuthForAccount(DEFAULT_ACCOUNT_ID)
  notifyActiveAuthChanged()
  notifyAccountSessionsChanged()
}
