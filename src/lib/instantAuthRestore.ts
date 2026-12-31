import type { Auth, User } from "firebase/auth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { isRevokedCredentialError } from "@/lib/sessionRevocation"

/**
 * Opens the app on the saved session instead of after Firebase re-checks it.
 *
 * Before it reports a restored user, the SDK (firebase/auth 1.13) waits for:
 *
 * 1. on Safari and mobile browsers, the Google popup iframe, which only a
 *    sign-in popup needs;
 * 2. a new ID token, when the saved one has expired (after an hour); and
 * 3. `accounts:lookup`, which re-reads the profile.
 *
 * That is two or more round trips to Google with nothing of the account on
 * screen, although the app already holds everything needed to draw it. Here
 * the saved user is published at once and the same check runs behind it. This
 * grants nothing new: the SDK already publishes the saved user unchecked when
 * it is offline, and the backend verifies the token on every request.
 *
 * These are SDK internals, so each is feature-checked. If one changes, the app
 * falls back to the SDK's own, slower start.
 */
type RestorableUser = User & {
  getIdToken: (forceRefresh?: boolean) => Promise<string>
}

type AuthInternals = Auth & {
  _popupRedirectResolver?: {
    readonly _shouldInitProactively?: boolean
    _initialize?: (auth: Auth) => Promise<unknown>
  } | null
  directlySetCurrentUser?: (user: User | null) => Promise<void>
  reloadAndSetCurrentUserOrClear?: (user: User) => Promise<void>
}

/** How long a signed-in start keeps the popup iframe out of its way. */
export const POPUP_WARMUP_DELAY_MS = 5_000

type ProfileListener = (auth: Auth) => void
const profileListeners = new Set<ProfileListener>()

/**
 * Called when the check behind a restored session finds a different profile
 * (a changed address, name or photo). Firebase updates the User in place and
 * reports no auth change for it.
 */
export function onRestoredProfileChanged(
  listener: ProfileListener
): () => void {
  profileListeners.add(listener)
  return () => profileListeners.delete(listener)
}

const profileOf = (user: User) =>
  JSON.stringify([
    user.email,
    user.emailVerified,
    user.displayName,
    user.photoURL,
    user.providerData.map((provider) => provider.providerId),
  ])

/**
 * Makes every caller share one refresh of an expired token. The first screen
 * sends dozens of requests at once, and the SDK would refresh for each.
 */
function shareFirstToken(user: RestorableUser): Promise<string> {
  const getIdToken = user.getIdToken
  const first = getIdToken.call(user)
  const shared = (forceRefresh?: boolean) =>
    forceRefresh ? getIdToken.call(user, true) : first
  user.getIdToken = shared
  const release = () => {
    // Back to the prototype's method.
    if (user.getIdToken === shared)
      delete (user as Partial<RestorableUser>).getIdToken
  }
  first.then(release, release)
  return first
}

async function checkRestoredUser(auth: Auth, user: User): Promise<void> {
  const before = profileOf(user)
  try {
    await user.reload()
  } catch (error) {
    // Only an ended session signs out. Offline, rate limited or a Google
    // outage says nothing about it.
    if (!isRevokedCredentialError(error)) return
    // The SDK has already signed out for the codes it recognises.
    if (auth.currentUser === user) await auth.signOut()
    return
  }
  if (auth.currentUser === user && profileOf(user) !== before)
    for (const listener of profileListeners) listener(auth)
}

function deferPopupIframe(auth: AuthInternals): void {
  const resolver = auth._popupRedirectResolver
  if (!resolver?._shouldInitProactively) return
  if (typeof resolver._initialize !== "function") return
  // The resolver is shared by every Auth instance on the page, so only this
  // instance's view of it changes.
  auth._popupRedirectResolver = Object.create(resolver, {
    _shouldInitProactively: { value: false },
  })
  // Safari blocks a popup that has to load the iframe first, so it is still
  // loaded ahead of the click: at once on the sign-in page, later otherwise.
  const warmUp = () => void resolver._initialize?.(auth).catch(() => {})
  void auth.authStateReady().then(() => {
    if (auth.currentUser) setTimeout(warmUp, POPUP_WARMUP_DELAY_MS)
    else warmUp()
  }, warmUp)
}

const prepared = new WeakSet<Auth>()

/**
 * Must run in the task that created `auth`, before the SDK restores. Later
 * calls for the same instance do nothing.
 */
export function restoreSessionInstantly(target: Auth): void {
  if (prepared.has(target)) return
  prepared.add(target)
  const auth = target as AuthInternals
  const sdkRestore = auth.reloadAndSetCurrentUserOrClear
  if (
    typeof sdkRestore !== "function" ||
    typeof auth.directlySetCurrentUser !== "function"
  )
    return
  deferPopupIframe(auth)
  auth.reloadAndSetCurrentUserOrClear = async (user) => {
    // An address may have been verified on another device since: opening on
    // the saved answer would send that account to the sign-in page.
    if (!canAccessAuthenticatedRoutes(user)) return sdkRestore.call(auth, user)
    // reload() reports a failure of this token too.
    shareFirstToken(user as RestorableUser).catch(() => {})
    await auth.directlySetCurrentUser?.(user)
    // Signing out waits for the restore that is running now, so the check
    // must not be awaited here.
    void checkRestoredUser(auth, user).catch((error) =>
      console.error("Failed to end an expired session:", error)
    )
  }
}
