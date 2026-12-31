import {
  type AuthProvider,
  EmailAuthProvider,
  type GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  signInWithCustomToken,
  unlink,
  updatePassword,
  type User,
  verifyBeforeUpdateEmail,
} from "firebase/auth"
import { Capacitor } from "@capacitor/core"
import { msg } from "@/i18n"
import {
  canAccessAuthenticatedRoutes,
  PASSWORD_PROVIDER_ID,
} from "@/lib/authAccess"
import { withActionCodeSettingsFallback } from "@/lib/authActionCodeSettings"
import { BLOCKED_ACCOUNT_MESSAGE } from "@/lib/blockedAccount"
import { sendBrandedVerificationEmail } from "@/lib/verificationEmail"
import {
  acquireNativeOAuthCredential,
  type FederatedProviderID,
  isFederatedProviderID,
  nativeMicrosoftIdToken,
  PROVIDER_APPLE,
  PROVIDER_GITHUB,
  PROVIDER_GOOGLE,
  PROVIDER_MICROSOFT,
  PROVIDER_TWITTER,
  providerLabel,
  resetNativeAuthBridge,
  webProviderFor,
} from "@/lib/authProviders"
import { sendEmailSignInLink } from "@/lib/emailLinkSignIn"
import { isDesktopApp } from "@/lib/platform"
import {
  exchangeMicrosoftSignIn,
  microsoftAvailableInCurrentShell,
} from "@/lib/microsoftSignIn"
import {
  createBittensorChallenge,
  listBittensorIdentities,
  verifyBittensorChallenge,
} from "@/api/bittensorAuth"
import { desktopLocalWallet } from "@/lib/bittensorSignIn"
import {
  connectWallets,
  sameWalletKey,
  signWithWallet,
  WalletError,
} from "@/lib/bittensorWallet"
import { getActiveAccountID, getActiveAuth } from "@/lib/firebase"
import { firebaseErrorCode } from "@/lib/firebaseErrors"
import { remintActiveSession } from "@/lib/sharedSession"

/**
 * Credential management for the signed-in user.
 *
 * Every operation resolves its target from `getActiveAuth().currentUser` at
 * call time. The `auth` export is reassigned when the active Ditto account
 * changes, so a captured instance or `User` can belong to a different account
 * by the time an await resumes.
 */

/** Thrown when the user dismisses the re-authentication step. */
export class ReauthCancelledError extends Error {
  constructor() {
    super("Re-authentication cancelled")
    this.name = "ReauthCancelledError"
  }
}

/**
 * Thrown when there is no way to re-authenticate this account: it has no
 * password, and none of its providers is one we can drive.
 *
 * `describeProviders` only recognises google/apple/github/twitter/microsoft,
 * so an account on some other provider (a generic OIDC tenant, phone) lands
 * here. Distinct from a cancellation so the UI reports it instead of
 * silently doing nothing.
 */
export class ReauthUnavailableError extends Error {
  constructor() {
    super("No usable re-authentication method for this account")
    this.name = "ReauthUnavailableError"
  }
}

/** Thrown when the active account changed mid-operation. */
export class ActiveAccountChangedError extends Error {
  constructor() {
    super("Active account changed during a credential operation")
    this.name = "ActiveAccountChangedError"
  }
}

export type ReauthInput =
  | { kind: "password"; password: string }
  | { kind: "oauth"; providerID: FederatedProviderID }
  | { kind: "bittensor" }

/** Supplies the credential the reauth step needs, or rejects to cancel. */
export type ResolveReauth = () => Promise<ReauthInput>

export type ProviderSummary = {
  email: string | null
  hasPassword: boolean
  federated: FederatedProviderID[]
  /** A password can be linked: the account has an email and no password yet. */
  canSetPassword: boolean
  /** Signed in only via a custom token (such as a Bittensor wallet), with no Firebase providerData entries. */
  isCustomAuthOnly: boolean
}

export function describeProviders(user: User | null): ProviderSummary {
  const providerIDs = (user?.providerData ?? []).map((p) => p.providerId)
  const email = user?.email ?? null
  const hasPassword = providerIDs.includes(PASSWORD_PROVIDER_ID)
  const federated = providerIDs.filter(isFederatedProviderID)
  return {
    email,
    hasPassword,
    federated,
    canSetPassword: !hasPassword && !!email,
    isCustomAuthOnly:
      !!user &&
      !hasPassword &&
      federated.length === 0 &&
      providerIDs.length === 0,
  }
}

export type SignInProviderID = FederatedProviderID | "password"

const ALL_FEDERATED_PROVIDERS: readonly FederatedProviderID[] = [
  PROVIDER_GOOGLE,
  PROVIDER_APPLE,
  PROVIDER_GITHUB,
  PROVIDER_TWITTER,
  PROVIDER_MICROSOFT,
]

/**
 * Federated sign-in providers that can be linked to `user` in this shell.
 * Native shells omit Microsoft because Firebase refuses Microsoft OAuth
 * credentials in `linkWithCredential`.
 */
export function linkableFederatedProviders(
  user: User | null
): FederatedProviderID[] {
  if (!user || import.meta.env.MODE === "chrome-extension") return []
  const linked = new Set(describeProviders(user).federated)
  const isNative = Capacitor.isNativePlatform()
  return ALL_FEDERATED_PROVIDERS.filter((providerID) => {
    if (linked.has(providerID)) return false
    if (providerID === PROVIDER_MICROSOFT) {
      return !isNative && microsoftAvailableInCurrentShell()
    }
    return true
  })
}

/**
 * Links an additional federated sign-in method (Google, Apple, GitHub, X, or
 * Microsoft on web) to the signed-in account, even if the account currently
 * has no email address (e.g. a Bittensor wallet-only account).
 */
export async function linkSignInProvider(
  providerID: FederatedProviderID,
  resolveReauth: ResolveReauth
): Promise<{ email: string | null }> {
  const user = requireActiveUser()
  const accountID = getActiveAccountID()
  const { uid } = user

  const assertSameAccount = (): User => {
    const current = getActiveAuth().currentUser
    if (!current || current.uid !== uid || getActiveAccountID() !== accountID) {
      throw new ActiveAccountChangedError()
    }
    return current
  }

  const performLink = async (target: User): Promise<void> => {
    if (!Capacitor.isNativePlatform()) {
      await linkWithPopup(target, webProviderFor(providerID))
      return
    }
    if (providerID === PROVIDER_MICROSOFT) {
      throw new ReauthUnavailableError()
    }
    await resetNativeAuthBridge()
    try {
      const credential = await acquireNativeOAuthCredential(providerID)
      await linkWithCredential(assertSameAccount(), credential)
    } finally {
      await resetNativeAuthBridge()
    }
  }

  try {
    await performLink(user)
  } catch (error) {
    if (firebaseErrorCode(error) !== "auth/requires-recent-login") throw error
    const input = await resolveReauth()
    await reauthenticate(assertSameAccount(), input)
    await performLink(assertSameAccount())
  }

  const refreshed = assertSameAccount()
  await refreshed.reload().catch(() => undefined)
  const latest = assertSameAccount()
  await remintActiveSession(latest, { forceRefresh: true }).catch(
    () => undefined
  )
  return { email: latest.email ?? null }
}

/** Require another method the current app can actually use for signing in. */
export function canUnlinkSignInProvider(
  user: User | null,
  providerID: SignInProviderID
): boolean {
  if (
    !user ||
    !user.providerData.some((provider) => provider.providerId === providerID)
  )
    return false
  const summary = describeProviders(user)
  return (
    (providerID !== PASSWORD_PROVIDER_ID &&
      summary.hasPassword &&
      !!user.email &&
      user.emailVerified) ||
    summary.federated.some(
      (id) =>
        id !== providerID &&
        (id !== PROVIDER_MICROSOFT || microsoftAvailableInCurrentShell())
    )
  )
}

/** Re-check the active account and the latest provider list immediately before removal. */
export async function unlinkSignInProvider(
  providerID: SignInProviderID,
  expected: { uid: string; accountID: string }
): Promise<void> {
  const activeAuth = getActiveAuth()
  const accountID = getActiveAccountID()
  const user = requireActiveUser()
  if (user.uid !== expected.uid || accountID !== expected.accountID)
    throw new ActiveAccountChangedError()
  await user.reload()
  const current = getActiveAuth().currentUser
  if (
    getActiveAuth() !== activeAuth ||
    getActiveAccountID() !== accountID ||
    current?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  if (!canUnlinkSignInProvider(current, providerID)) {
    throw Object.assign(
      new Error("Another usable sign-in method is required"),
      { code: "auth/last-sign-in-method" }
    )
  }
  await unlink(current, providerID)
  // The shared cookie is a separate snapshot of the user's token claims.
  // Re-mint it on a best-effort basis only if this account remains active.
  if (
    getActiveAccountID() === accountID &&
    getActiveAuth().currentUser === current
  ) {
    await remintActiveSession(current)
  }
}

function requireActiveUser(): User {
  const user = getActiveAuth().currentUser
  if (!user) throw new Error("No signed-in user")
  return user
}

/** The providers `user` can sign in with again from here. */
export function confirmableProviders(user: User | null): FederatedProviderID[] {
  // Desktop signs in through the browser, which only the sign-in screen does.
  // Its own popup has no session, and Google refuses to open there.
  // Chrome extension MV3 builds omit Firebase's popup OAuth loader.
  if (isDesktopApp() || import.meta.env.MODE === "chrome-extension") return []
  const active = user?.uid === getActiveAuth().currentUser?.uid
  return describeProviders(user).federated.filter(
    (id) =>
      id !== PROVIDER_MICROSOFT ||
      // The native app can only do this for the active account.
      (Capacitor.isNativePlatform()
        ? active
        : microsoftAvailableInCurrentShell())
  )
}

/**
 * Signs `user` in again and returns the user to act as from now on. It can be an
 * account other than the active one, which stays active.
 */
export async function reauthenticateUser(
  user: User,
  input: ReauthInput
): Promise<User> {
  await reauthenticate(user, input)
  // A wallet or native Microsoft sign-in replaces the active user object.
  const current = getActiveAuth().currentUser
  const confirmed = current?.uid === user.uid ? current : user
  // The next request must carry the new sign-in time.
  await confirmed.getIdToken(true)
  return confirmed
}

/**
 * Lets the person choose the account. Otherwise Google takes the one signed in
 * first, which is the wrong one for somebody with two.
 */
function confirmProviderFor(
  user: User,
  { providerID }: Extract<ReauthInput, { kind: "oauth" }>
): AuthProvider {
  const provider = webProviderFor(providerID)
  if (providerID === PROVIDER_GOOGLE) {
    const email = user.providerData.find(
      (entry) => entry.providerId === providerID
    )?.email
    ;(provider as GoogleAuthProvider).setCustomParameters({
      prompt: "select_account",
      ...(email ? { login_hint: email } : {}),
    })
  }
  return provider
}

async function reauthenticate(user: User, input: ReauthInput): Promise<void> {
  if (input.kind === "password") {
    if (!user.email) throw new Error("Account has no email to re-authenticate")
    await reauthenticateWithCredential(
      user,
      EmailAuthProvider.credential(user.email, input.password)
    )
    return
  }

  if (input.kind === "bittensor") {
    await reauthenticateBittensorWallet(user)
    return
  }

  if (!Capacitor.isNativePlatform()) {
    await reauthenticateWithPopup(user, confirmProviderFor(user, input))
    return
  }

  // The native plugin's session is a singleton shared across account slots, so
  // clear it on both sides of the flow rather than leaving another account's
  // session behind.
  await resetNativeAuthBridge()
  try {
    if (input.providerID === PROVIDER_MICROSOFT) {
      await reauthenticateNativeMicrosoft(user)
      return
    }
    const credential = await acquireNativeOAuthCredential(input.providerID)
    await reauthenticateWithCredential(user, credential)
  } finally {
    await resetNativeAuthBridge()
  }
}

/**
 * Firebase has no native Microsoft credential to re-authenticate with, so this
 * signs the same account in again with a custom token from a fresh Microsoft
 * sign-in. That gives the active account a recent sign-in, which is all
 * re-authentication proves; `withReauth` re-reads the current user afterwards.
 * A Microsoft account that belongs to another Ditto user is refused before
 * anything is signed in. Until the custom-token sign-in, only the native
 * plugin's own session holds the Microsoft account (reset by the caller); the
 * app's Firebase JS session is untouched.
 *
 * The native prompt and the exchange both await, so the active account can
 * change meanwhile: the sign-in goes to the auth instance captured up front,
 * and only while it is still the active one for the same user.
 */
async function reauthenticateNativeMicrosoft(user: User): Promise<void> {
  const auth = getActiveAuth()
  const accountID = getActiveAccountID()
  const idToken = await nativeMicrosoftIdToken()
  const { userID, customToken } = await exchangeMicrosoftSignIn(idToken)
  if (
    getActiveAuth() !== auth ||
    getActiveAccountID() !== accountID ||
    auth.currentUser?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  if (userID !== user.uid) {
    throw Object.assign(
      new Error("That Microsoft account belongs to a different user"),
      { code: "auth/user-mismatch" }
    )
  }
  await signInWithCustomToken(auth, customToken)
}

/**
 * Re-authenticates a Bittensor wallet account by signing a fresh challenge
 * with the wallet holding its linked coldkey (desktop local wallet or browser
 * extension) and verifying the minted custom token belongs to the same uid
 * before refreshing the active Firebase session.
 */
async function reauthenticateBittensorWallet(user: User): Promise<void> {
  const auth = getActiveAuth()
  const accountID = getActiveAccountID()
  const assertStillActive = () => {
    if (
      getActiveAuth() !== auth ||
      getActiveAccountID() !== accountID ||
      auth.currentUser?.uid !== user.uid
    ) {
      throw new ActiveAccountChangedError()
    }
  }

  // Fail closed: never sign a `purpose: "sign-in"` challenge unless the wallet
  // matches a verified `sign-in` identity already owned by this account, since
  // VerifyBittensorChallenge creates a new account for unregistered keys.
  const identities = await listBittensorIdentities()
  assertStillActive()
  const signInIdentities = identities.filter((id) => id.kind === "sign-in")
  if (signInIdentities.length === 0) {
    throw Object.assign(
      new Error("This account has no Bittensor sign-in wallet linked"),
      { code: "auth/user-mismatch" }
    )
  }

  let verified: { userID?: string; customToken?: string } | null = null

  const localWallet = desktopLocalWallet()
  if (localWallet) {
    try {
      const status = await localWallet.status().catch(() => null)
      if (status?.available && status.hasWallet) {
        const address = await localWallet.address()
        assertStillActive()
        const matchedIdentity = address.ok
          ? signInIdentities.find((id) =>
              sameWalletKey(id.address, address.value)
            )
          : undefined
        if (address.ok && matchedIdentity) {
          const challenge = await createBittensorChallenge({
            address: address.value,
            cryptoType:
              matchedIdentity.cryptoType === "sr25519" ? "sr25519" : "ed25519",
            purpose: "sign-in",
          })
          assertStillActive()
          const signature = await localWallet.signChallenge(challenge.message)
          assertStillActive()
          if (signature.ok) {
            verified = await verifyBittensorChallenge({
              challengeId: challenge.challengeId,
              signature: signature.value,
            })
          }
        }
      }
    } catch (error) {
      if (error instanceof ActiveAccountChangedError) throw error
      assertStillActive()
      throw error
    }
  }

  if (!verified) {
    const accounts = await connectWallets()
    assertStillActive()
    const matched = accounts.find((account) =>
      signInIdentities.some((id) => sameWalletKey(account.address, id.address))
    )
    if (!matched) {
      throw Object.assign(
        new Error("That wallet does not contain this account's coldkey"),
        { code: "auth/user-mismatch" }
      )
    }
    const challenge = await createBittensorChallenge({
      address: matched.address,
      cryptoType: matched.cryptoType,
      purpose: "sign-in",
    })
    assertStillActive()
    const signature = await signWithWallet(matched, challenge.message)
    assertStillActive()
    verified = await verifyBittensorChallenge({
      challengeId: challenge.challengeId,
      signature,
    })
  }

  assertStillActive()
  if (!verified?.customToken) {
    throw Object.assign(
      new Error("Bittensor wallet verification returned no session"),
      { code: "auth/invalid-credential" }
    )
  }
  if (verified.userID !== user.uid) {
    throw Object.assign(
      new Error("That Bittensor wallet belongs to a different user"),
      { code: "auth/user-mismatch" }
    )
  }
  await signInWithCustomToken(auth, verified.customToken)
}

/**
 * Runs a credential operation, re-authenticating first or on demand.
 *
 * A user who HAS a password is re-authenticated **before** the operation, every
 * time. `updatePassword` and `verifyBeforeUpdateEmail` do not take the old
 * password and succeed on their own inside Firebase's recent-login window, so
 * checking only when Firebase complains left the "Current password" field
 * decorative: a wrong value in it was ignored and the change went through
 * anyway. Verified against the preview — the field must mean what it says, and
 * a live session must not be enough to rotate a password.
 *
 * An OAuth-only user has no password to check and no field to fill, so their
 * provider round-trip stays lazy: it happens only if Firebase asks.
 */
export async function withReauth<T>(
  op: (user: User) => Promise<T>,
  resolveReauth: ResolveReauth
): Promise<T> {
  const user = requireActiveUser()
  const accountID = getActiveAccountID()
  const { uid } = user

  const assertSameAccount = (): User => {
    const current = getActiveAuth().currentUser
    // The account can be switched while a popup or native flow is open. Acting
    // on the stale user here would mutate the wrong account's credentials.
    if (!current || current.uid !== uid || getActiveAccountID() !== accountID) {
      throw new ActiveAccountChangedError()
    }
    return current
  }

  if (describeProviders(user).hasPassword) {
    const input = await resolveReauth()
    await reauthenticate(assertSameAccount(), input)
    return await op(assertSameAccount())
  }

  try {
    return await op(user)
  } catch (error) {
    if (firebaseErrorCode(error) !== "auth/requires-recent-login") throw error

    const input = await resolveReauth()
    await reauthenticate(assertSameAccount(), input)
    return await op(assertSameAccount())
  }
}

/**
 * Starts an email change by sending a confirmation link to the new address.
 *
 * The address only changes once that link is opened. `updateEmail` would change
 * it immediately, but the project has email enumeration protection enabled,
 * which disables that call — and proving ownership is required anyway, because
 * staff authority is derived from a verified email domain.
 */
export async function changeEmail(
  newEmail: string,
  resolveReauth: ResolveReauth
): Promise<{ pendingEmail: string }> {
  const pendingEmail = newEmail.trim().toLowerCase()
  if (!pendingEmail) throw new Error("An email address is required")

  await withReauth(
    (user) =>
      withActionCodeSettingsFallback((settings) =>
        verifyBeforeUpdateEmail(user, pendingEmail, settings)
      ),
    resolveReauth
  )

  return { pendingEmail }
}

/**
 * Replaces the shared session cookie that the change just invalidated.
 *
 * Firebase revokes every credential minted before a password change, and the
 * backend checks for that on every request. The Firebase SDK re-mints its own
 * tokens for the browser doing the change, but the first-party `__session`
 * cookie behind the consoles and share pages is left behind — so this browser
 * would lose them silently while the app kept working. The re-authentication
 * that `withReauth` just performed is what lets the backend's recent-sign-in
 * gate accept a new one.
 *
 * Deliberately not done for `changeEmail`: `verifyBeforeUpdateEmail` changes
 * nothing yet. The revocation happens when the user opens the link, possibly
 * on another device, so there is no cookie to replace here.
 */
async function replaceRevokedSessionCookie(
  user: User,
  options?: { forceRefresh?: boolean }
): Promise<void> {
  if (getActiveAuth().currentUser !== user) return
  await remintActiveSession(user, options)
}

export async function changePassword(
  newPassword: string,
  resolveReauth: ResolveReauth
): Promise<void> {
  const user = await withReauth(async (user) => {
    await updatePassword(user, newPassword)
    return user
  }, resolveReauth)
  await replaceRevokedSessionCookie(user)
}

export type CreatePasswordResult = {
  /**
   * True when linking left the account unable to reach authenticated routes, so
   * a verification email was sent. Expected to stay false — see below.
   */
  needsEmailVerification: boolean
}

/**
 * Adds a password to an account that only has federated providers.
 *
 * The credential is always built from `user.email`. `EmailAuthProvider.credential`
 * accepts any address, and passing a different one makes Identity Platform
 * change the account email and mark it unverified — with no proof of ownership,
 * which would defeat the whole point of routing email changes through
 * `verifyBeforeUpdateEmail`. There is deliberately no email parameter here.
 */
export async function createPassword(
  newPassword: string,
  resolveReauth: ResolveReauth
): Promise<CreatePasswordResult> {
  const existing = requireActiveUser()
  const email = existing.email
  if (!email) {
    throw new Error(
      "Add an email address to this account before setting a password"
    )
  }
  // Answer from our own state rather than letting Firebase decide. A repeat
  // submission otherwise surfaces whichever code the backend picks for "that
  // address is taken" — which, for the user's OWN account, reads as though
  // someone else owns it.
  if (describeProviders(existing).hasPassword) {
    throw Object.assign(new Error("This account already has a password"), {
      code: "auth/provider-already-linked",
    })
  }

  const user = await withReauth(async (user) => {
    await linkWithCredential(
      user,
      EmailAuthProvider.credential(email, newPassword)
    )
    return user
  }, resolveReauth)

  // Linking keeps the federated provider, so `hasNonPasswordProvider` stays
  // true and the email-verification route gate cannot start applying. Verify
  // that rather than trusting it: if the account somehow came back as an
  // unverified password-only user, it would be bounced to /login on the next
  // navigation, so send the verification email and say so.
  await user.reload()
  await user.getIdToken(true)

  // The forced refresh just above already produced a current token.
  await replaceRevokedSessionCookie(user, { forceRefresh: false })

  const refreshed = user
  if (!canAccessAuthenticatedRoutes(refreshed)) {
    await sendBrandedVerificationEmail(refreshed)
    return { needsEmailVerification: true }
  }

  return { needsEmailVerification: false }
}

/** Sends a reset link to the signed-in user's own address. */
export async function sendPasswordResetToSelf(): Promise<{ email: string }> {
  const auth = getActiveAuth()
  const email = auth.currentUser?.email
  if (!email) throw new Error("Account has no email address")

  await withActionCodeSettingsFallback((settings) =>
    sendPasswordResetEmail(auth, email, settings)
  )
  return { email }
}

/** Sends a passwordless email sign-in link to the signed-in user's address. */
export async function sendEmailSignInLinkToSelf(): Promise<{ email: string }> {
  const auth = getActiveAuth()
  const email = auth.currentUser?.email
  if (!email) throw new Error("Account has no email address")

  return await sendEmailSignInLink(auth, email)
}

const CREDENTIAL_ERROR_MESSAGES: Record<string, string> = {
  // Email change
  "auth/invalid-email": msg("That doesn't look like a valid email address."),
  "auth/email-already-in-use": msg(
    "That email is already used by another Ditto account."
  ),
  "auth/operation-not-allowed": msg(
    "This change isn't available right now. Please contact support."
  ),
  "auth/unauthorized-continue-uri": msg(
    "We couldn't send the email from this build. Try again on app.heyditto.ai."
  ),
  "auth/invalid-continue-uri": msg(
    "We couldn't send the email from this build. Try again on app.heyditto.ai."
  ),

  // Password
  "auth/weak-password": msg("Please use at least 6 characters."),
  "auth/password-does-not-meet-requirements": msg(
    "That password doesn't meet the requirements. Please choose a stronger one."
  ),

  // Linking a sign-in method
  "auth/provider-already-linked": msg(
    "This sign-in method is already linked to your account."
  ),
  "auth/credential-already-in-use": msg(
    "Those credentials already belong to another Ditto account."
  ),

  // Re-authentication
  "auth/invalid-credential": msg("That password isn't right."),
  // Retained as an alias: enumeration protection collapses this into
  // invalid-credential, but the SDK is free to report either.
  "auth/wrong-password": msg("That password isn't right."),
  "auth/missing-password": msg("Please enter your current password."),
  "auth/user-mismatch": msg(
    "That's a different account. Reload the page and try again."
  ),
  "auth/popup-blocked": msg(
    "Allow popups for this site so we can confirm it's you."
  ),
  "auth/unauthorized-domain": msg(
    "Confirming with your sign-in provider isn't available on this build."
  ),

  // Session and transport
  "auth/too-many-requests": msg(
    "Too many attempts. Please try again in a few minutes."
  ),
  "auth/user-token-expired": msg("Your session expired. Please sign in again."),
  "auth/user-disabled": BLOCKED_ACCOUNT_MESSAGE,
  account_blocked: BLOCKED_ACCOUNT_MESSAGE,
  "auth/network-request-failed": msg(
    "Network error. Check your connection and try again."
  ),
  "auth/requires-recent-login": msg("Please confirm it's you and try again."),
  "auth/last-sign-in-method": msg(
    "Keep another sign-in method before removing this one."
  ),
}

/** Codes that mean the user backed out, not that anything failed. */
const SILENT_ERROR_CODES = [
  "auth/popup-closed-by-user",
  "auth/cancelled-popup-request",
  "auth/user-cancelled",
]

/**
 * True when an error should leave the UI silent — the user cancelled a popup or
 * dismissed the reauth prompt.
 */
export function isCancelledCredentialError(error: unknown): boolean {
  if (error instanceof ReauthCancelledError) return true
  if (error instanceof WalletError && error.kind === "rejected") return true
  const code = firebaseErrorCode(error)
  return code !== undefined && SILENT_ERROR_CODES.includes(code)
}

/**
 * Message for a failed credential operation, as an untranslated `msg` string —
 * pass it through the caller's `t()`.
 */
export function mapCredentialError(
  error: unknown,
  fallback: string = msg("Something went wrong. Please try again.")
): string {
  if (error instanceof ActiveAccountChangedError) {
    return msg("Your active account changed. Please try again.")
  }
  if (error instanceof ReauthUnavailableError) {
    return msg(
      "We can't confirm your identity for this sign-in method. Please contact support."
    )
  }
  const code = firebaseErrorCode(error)
  if (code && CREDENTIAL_ERROR_MESSAGES[code]) {
    return CREDENTIAL_ERROR_MESSAGES[code]
  }
  return fallback
}

export { providerLabel }
