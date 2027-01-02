import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import { Auth, User } from "firebase/auth"
import {
  BLOCKED_ACCOUNT_MESSAGE,
  isBlockedAccountError,
} from "@/lib/blockedAccount"
import { toast } from "@/lib/toast"
import { forgetSurfaceDrafts } from "@/lib/surfaceDraftSession"
import { forgetAccountDrafts } from "@/lib/draftSessionRetention"
import { deleteRecordingsForUser } from "@/lib/dictation/recordingStore"
import { resetChatEmotes } from "@/lib/chatEmote"
import { resetChatProgress } from "@/lib/chatProgress"
import { resetBackgroundTaskStatus } from "@/lib/backgroundTaskStatus"
import {
  forgetWakeWordPreference,
  WAKE_WORD_STORAGE_KEY,
} from "@/lib/wakeWord/preferences"
import { runAccountTransition } from "@/lib/accountTransition"
import {
  admitPrincipal,
  bindPublishedPrincipal,
  holdPrincipal,
  notifyPrincipalChanged,
} from "@/lib/principalGate"
import {
  declareDesktopAccount,
  forgetDesktopAccount,
} from "@/lib/desktopIdentity"
import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  useContext,
} from "solid-js"
import {
  beginAddAccountSession,
  DEFAULT_ACCOUNT_ID,
  getActiveAccountID,
  getActiveAuth,
  hydrateAccountSession,
  listAccountSessions,
  listSignedInUsers,
  onAccountSessionsChanged,
  onActiveAuthChanged,
  removeAccountSession,
  removeAllAccountSessions,
  restoreAccountSessionUser,
  setActiveAccountSession,
  syncActiveAccountSession,
} from "../lib/firebase"
import type { DittoAccountSession } from "../lib/firebase"
import {
  enrollAccount,
  mirrorRemove,
  mirrorSignIn,
  mirrorSwitch,
  readSharedSession,
  requestHandoff,
  sharedSessionSupported,
} from "../lib/sharedSession"
import {
  consumeAuthPortalReturnPending,
  isAuthPortalReturnPending,
} from "../lib/authPortalRedirect"
import {
  ACCOUNT_SESSIONS_STORAGE_KEY,
  ACTIVE_ACCOUNT_STORAGE_KEY,
} from "../lib/authStorageKeys"
import {
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  isDevAPIBaseSelectionEnabled,
} from "../lib/apiBase"
import { unregisterNativeNotificationDevice } from "@/api/nativeNotifications"
import { prefetchQueries } from "../lib/prefetchQueries"
import {
  clearQueryCaches,
  forgetAccountQueries,
  queryClient,
} from "../lib/queryClient"
import {
  forgetAccountStorage,
  isAlwaysKept,
  isWaitingWork,
  type UnsavedWork,
} from "@/lib/accountStorage"
// Keeps every account's places under one key, so it has to be loaded to let go
// of one. It does so when forgetAccountStorage runs, as codeThreads does.
import "@/lib/artifactWorkspaceState"
import { setCodeThreadAccount } from "@/lib/codeThreads"
import {
  setGenUIDraftAccount,
  settleUnownedGenUIDrafts,
} from "@/lib/genUIDrafts"
import { settleUnownedTweetDrafts } from "@/lib/tweetDrafts"
import { forgetAccountWorkbooks } from "@/components/workbook/workbookDrafts"
import {
  clearAgentsHomeSnapshot,
  clearAllAgentsHomeSnapshots,
} from "@/lib/agentsHomeSnapshot"
import {
  clearAllMainFeedSnapshots,
  clearMainFeedSnapshot,
} from "@/lib/mainFeedSnapshot"
import {
  clearAllTermsConsentSnapshots,
  clearTermsConsentSnapshot,
} from "@/lib/tosConsentSnapshot"
import { msg, useT } from "@/i18n"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import { markDeviceSignedIn } from "@/lib/desktopInstantStart"
import { onCredentialRevoked } from "@/lib/sessionRevocation"
import { onRestoredProfileChanged } from "@/lib/instantAuthRestore"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { userQueryKey } from "./useUser"
import { preloadAvatar } from "./useUserAvatar"
import { getDeviceID } from "@/lib/deviceId"
import { isWebPushSupported } from "@/lib/webPush"
import type { JSX } from "@solidjs/web"
import {
  clearSubjectUnlock,
  syncSubjectUnlockAccount,
} from "@/lib/subjectUnlock"

/** Native store billing. The web app never needs it, so it loads on use. */
const revenueCatPurchases = () => import("../lib/revenueCatPurchases")

type AuthContextType = {
  user: Accessor<User | null>
  isLoading: Accessor<boolean>
  error: Accessor<Error | null>
  accountSessions: Accessor<DittoAccountSession[]>
  activeAccountID: Accessor<string>
  accountScopedStateVersion: Accessor<number>
  /** Whether the published user still matches Firebase's active principal. */
  isCurrentPrincipal: () => boolean
  addAccount: () => Promise<void>
  switchAccount: (accountID: string) => Promise<void>
  removeAccount: (accountID: string) => Promise<void>
  signOut: () => Promise<void>
  signOutAll: () => Promise<void>
  getToken: () => Promise<string | undefined>
  /**
   * Re-publishes the active Firebase User after an in-place mutation such as
   * `reload()` flipping `emailVerified` to `true` (where Firebase does not
   * fire `onAuthStateChanged`).
   */
  refreshUser: () => void
}

const AuthContext = createContext<AuthContextType | null>(null)
const LOGOUT_STORAGE_KEYS_TO_PRESERVE = [
  "hasSeenTOS",
  ACCOUNT_SESSIONS_STORAGE_KEY,
  ACTIVE_ACCOUNT_STORAGE_KEY,
  // Kept by account; the one that leaves is forgotten on its own.
  WAKE_WORD_STORAGE_KEY,
]

function shouldPreserveLogoutStorageKey(key: string) {
  return (
    isAlwaysKept(key) ||
    isWaitingWork(key) ||
    LOGOUT_STORAGE_KEYS_TO_PRESERVE.includes(key) ||
    (key === DEV_API_BASE_LOCAL_STORAGE_KEY &&
      isDevAPIBaseSelectionEnabled()) ||
    key.startsWith("firebase:") ||
    key.startsWith("ditto.auth.")
  )
}

/**
 * Nobody is signed in any more: clear what the accounts here left behind,
 * including settings. While someone still is, this would take theirs.
 */
function clearLogoutStorage() {
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key) keys.push(key)
  }

  for (const key of keys) {
    if (!shouldPreserveLogoutStorageKey(key)) localStorage.removeItem(key)
  }
}

/** Long enough for a large spreadsheet; storage that hangs must not. */
const LOCAL_CLEANUP_LIMIT_MS = 3_000
const withinLimit = async (work: Promise<unknown>) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise((resolve) => {
    timer = setTimeout(resolve, LOCAL_CLEANUP_LIMIT_MS)
  })
  await Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

/**
 * Access the authentication state.
 */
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
  const t = useT()
  const initialAuth = getActiveAuth()
  const initialUser = initialAuth.currentUser
  const [user, setUserSignal] = createSignal<User | null>(initialUser, {
    equals: false,
  })
  // The principal gate reads this synchronously: a signal write may not be
  // visible until the next flush, which would refuse the new account's first
  // requests as if they came from the old screen.
  let publishedUID = initialUser?.uid ?? null
  let publishedUser: User | null = initialUser
  let publishedEmailVerified = initialUser?.emailVerified ?? false
  let publishedEmail = initialUser?.email ?? null
  // Desktop instant start never runs by itself where anyone signed in.
  if (initialUser) markDeviceSignedIn()
  setCodeThreadAccount(publishedUID ?? "")
  setGenUIDraftAccount(publishedUID ?? "")
  const setUser = (next: User | null, options?: { force?: boolean }) => {
    const nextEmailVerified = next?.emailVerified ?? false
    const nextEmail = next?.email ?? null
    if (
      !options?.force &&
      next === publishedUser &&
      nextEmailVerified === publishedEmailVerified &&
      nextEmail === publishedEmail
    ) {
      return
    }
    publishedUID = next?.uid ?? null
    setCodeThreadAccount(publishedUID ?? "")
    setGenUIDraftAccount(publishedUID ?? "")
    publishedUser = next
    publishedEmailVerified = nextEmailVerified
    publishedEmail = nextEmail
    if (next) markDeviceSignedIn()
    setUserSignal(next)
  }
  // Firebase's currentUser is not a Solid signal. Notify consumers when its
  // identity changes even if publication waits for an open composition.
  const [observedPrincipalUID, setObservedPrincipalUID] = createSignal(
    initialUser?.uid ?? null
  )
  const [isLoading, setIsLoading] = createSignal(!initialUser)
  const [error, setError] = createSignal<Error | null>(null)
  const [accountSessions, setAccountSessions] = createSignal<
    DittoAccountSession[]
  >(listAccountSessions())
  const [activeAccountID, setActiveAccountID] =
    createSignal(getActiveAccountID())
  const [accountScopedStateVersion, setAccountScopedStateVersion] =
    createSignal(0)

  let unsubscribeAuth: (() => void) | undefined
  let unsubscribeBeforeAuth: (() => void) | undefined
  let abortActiveAuthPreparation: (() => void) | undefined
  let authSubscriptionVersion = 0
  let accountTransitionAttempt = 0

  /**
   * Pushes a changed email address through to the backend.
   *
   * An email change completes out of band: the user opens a link in their
   * mail client, possibly on another device, so the app never observes the
   * moment it happens. What it can observe is that the stored session
   * address for this slot no longer matches Firebase.
   *
   * Requests fetch the ID token without forcing a refresh, so its `email`
   * claim — which is what the backend reconciles `users.email` from — can
   * lag the real change by up to an hour. Forcing one refresh and refetching
   * the profile closes that window immediately.
   */
  const reconcileChangedEmail = async (firebaseUser: User) => {
    try {
      await firebaseUser.getIdToken(true)
      // Scoped to this uid on purpose: another signed-in account's cached
      // profile is unaffected by this one's email changing.
      await queryClient.invalidateQueries({
        queryKey: userQueryKey(firebaseUser.uid),
      })
    } catch (err) {
      console.error("Failed to reconcile a changed email address:", err)
    }
  }

  const subscribeToAuth = (nextAuth: Auth) => {
    const preparedAuthRestores: Array<() => void> = []
    const abortPreparation = () => preparedAuthRestores.pop()?.()
    abortActiveAuthPreparation = abortPreparation
    const subscribedAccountID = getActiveAccountID()
    const subscriptionVersion = authSubscriptionVersion + 1
    authSubscriptionVersion = subscriptionVersion
    unsubscribeAuth?.()
    unsubscribeBeforeAuth?.()
    {
      setObservedPrincipalUID(nextAuth.currentUser?.uid ?? null)
      setActiveAccountID(subscribedAccountID)
      setUser(nextAuth.currentUser)
      setIsLoading(!nextAuth.currentUser)
      setError(null)
    }

    // Firebase calls this before same-tab sign-in/sign-out changes currentUser.
    // Its cross-tab storage path skips middleware; the observer below protects
    // UI publication and the composer independently guards the real principal.
    if (typeof nextAuth.beforeAuthStateChanged === "function") {
      unsubscribeBeforeAuth = nextAuth.beforeAuthStateChanged(
        async (incoming) => {
          const originalUID = nextAuth.currentUser?.uid ?? null
          if (originalUID === (incoming?.uid ?? null)) return
          if (getActiveAuth() !== nextAuth) return
          const attempt = ++accountTransitionAttempt
          const principalStillOriginal = () =>
            subscriptionVersion === authSubscriptionVersion &&
            getActiveAuth() === nextAuth &&
            (nextAuth.currentUser?.uid ?? null) === originalUID
          const stillOriginal = () =>
            attempt === accountTransitionAttempt && principalStillOriginal()
          const prepared = await runAccountTransition(
            (restore) => {
              preparedAuthRestores.push(restore)
              return true
            },
            stillOriginal,
            principalStillOriginal
          )
          if (!prepared && getActiveAuth() === nextAuth)
            throw new Error("Account transition superseded")
        },
        () => {
          abortPreparation()
        }
      )
    }

    unsubscribeAuth = nextAuth.onAuthStateChanged(
      (firebaseUser) => {
        if (subscriptionVersion !== authSubscriptionVersion) return
        setObservedPrincipalUID(nextAuth.currentUser?.uid ?? null)
        const applyUser = () => {
          if ((firebaseUser?.uid ?? null) !== (user()?.uid ?? null))
            preparedAuthRestores.length = 0
          {
            setUser(firebaseUser)
            setIsLoading(false)
          }
          if (firebaseUser) {
            // Read the stored account before syncActiveAccountSession
            // overwrites it, so an email change or first-time email addition
            // on an existing wallet-only account is still detectable here.
            const storedAccount = listAccountSessions().find(
              (account) => account.id === subscribedAccountID
            )
            const storedEmail = storedAccount?.email ?? null
            syncActiveAccountSession(firebaseUser, subscribedAccountID)
            if (
              storedAccount &&
              (!storedAccount.uid || storedAccount.uid === firebaseUser.uid) &&
              (firebaseUser.email ?? "") !== (storedEmail ?? "")
            ) {
              void reconcileChangedEmail(firebaseUser)
            }
            // A sign-in that just happened also becomes the active shared
            // session, so the consoles and share pages follow this account.
            void mirrorSignIn(firebaseUser)
            if (firebaseUser.photoURL) {
              preloadAvatar(firebaseUser.photoURL)
            }
            // Prefetch modal queries after auth ready
            prefetchQueries(firebaseUser.uid)
          }
        }
        if (
          preparedAuthRestores.length === 0 &&
          (firebaseUser?.uid ?? null) !== (user()?.uid ?? null)
        ) {
          const expectedUID = firebaseUser?.uid ?? null
          // Until this settles the screen still shows the published account
          // while Firebase holds another principal: hold credentialed work.
          const releaseHold = holdPrincipal()
          void runAccountTransition(
            applyUser,
            () =>
              subscriptionVersion === authSubscriptionVersion &&
              getActiveAuth() === nextAuth &&
              (nextAuth.currentUser?.uid ?? null) === expectedUID,
            () =>
              subscriptionVersion === authSubscriptionVersion &&
              getActiveAuth() === nextAuth &&
              (nextAuth.currentUser?.uid ?? null) === (user()?.uid ?? null)
          )
            .catch((err) =>
              console.error("Failed to apply auth transition:", err)
            )
            .finally(releaseHold)
          return
        }
        applyUser()
      },
      (err) => {
        if (subscriptionVersion !== authSubscriptionVersion) return
        {
          setError(err as Error)
          setIsLoading(false)
        }
      }
    )
  }

  // Requests and tokens wait while the published account is not Firebase's
  // principal, and run only if that account is still the one on screen.
  createEffect(
    () => [user()?.uid ?? null, observedPrincipalUID()] as const,
    () => notifyPrincipalChanged()
  )

  onSettled(() => {
    const unbindPublishedPrincipal = bindPublishedPrincipal(() => publishedUID)
    subscribeToAuth(initialAuth)
    const unsubscribeActiveAuth = onActiveAuthChanged(subscribeToAuth)
    const unsubscribeAccountSessions =
      onAccountSessionsChanged(setAccountSessions)
    return () => {
      unsubscribeAuth?.()
      unsubscribeBeforeAuth?.()
      abortActiveAuthPreparation = undefined
      unbindPublishedPrincipal()
      unsubscribeActiveAuth()
      unsubscribeAccountSessions()
    }
  })

  // Accounts signed in on other HeyDitto sites (via the shared cookie roster)
  // are hydrated into the app once per page load, so both consoles and the
  // app agree on which accounts this browser holds. Active account unchanged
  // unless the app had nobody signed in.
  // Reconciliation runs in both directions: accounts signed in here but
  // missing from the roster are enrolled first (accounts that pre-date the
  // roster, or whose sign-in mirror failed), then roster accounts missing
  // here are hydrated.
  let hydrated = false
  const hydrateSharedAccounts = async () => {
    if (hydrated || !sharedSessionSupported()) return
    hydrated = true
    let shared = await readSharedSession()
    // A roster that could not be read is not an empty one. Enrolling against
    // it would re-mint the cookie of every account it already holds.
    if (!shared) return
    const rosterUIDs = new Set(shared.accounts.map((account) => account.userID))
    let enrolled = 0
    for (const { user: signedInUser } of await listSignedInUsers()) {
      if (rosterUIDs.has(signedInUser.uid)) continue
      const outcome = await enrollAccount(signedInUser)
      if (outcome === "enrolled") {
        rosterUIDs.add(signedInUser.uid)
        enrolled += 1
        continue
      }
      // A 401 is normally about this account's own token and says nothing
      // about the next one. A full roster (the backend's 409), any other
      // refusal and a request that got no answer would repeat for every
      // later account, and each attempt still fetches an ID token and sends
      // the whole cookie jar, so stop.
      if (outcome !== "failed") break
    }
    if (enrolled > 0) shared = await readSharedSession()
    if (!shared || shared.accounts.length === 0) return
    const known = new Set(listAccountSessions().map((account) => account.uid))
    const currentUser = getActiveAuth().currentUser
    if (currentUser) known.add(currentUser.uid)
    let firstHydratedID: string | null = null
    for (const account of shared.accounts) {
      if (known.has(account.userID)) continue
      const token = await requestHandoff(account.userID)
      if (!token) continue
      try {
        const session = await hydrateAccountSession(token)
        firstHydratedID ??= session.id
        known.add(account.userID)
      } catch (err) {
        console.warn("[sharedSession] could not hydrate account", err)
      }
    }
    // Only a browser that never chose a slot adopts a shared account — unless
    // this tab explicitly returned from an auth.heyditto.ai portal sign-in to a
    // non-login app destination. Returning to /login or /signup (e.g. pressing
    // Back without signing in) clears the return marker so a stale account is
    // never silently adopted.
    const onAuthRoute =
      typeof window !== "undefined" &&
      (window.location.pathname === "/login" ||
        window.location.pathname === "/signup")
    const portalReturn = onAuthRoute
      ? (consumeAuthPortalReturnPending(), false)
      : isAuthPortalReturnPending()
    const targetSessionID =
      (portalReturn && shared.userID
        ? listAccountSessions().find((entry) => entry.uid === shared.userID)?.id
        : undefined) ?? firstHydratedID
    const canAdopt = () =>
      (portalReturn || getActiveAccountID() === DEFAULT_ACCOUNT_ID) &&
      !getActiveAuth().currentUser &&
      !user()
    if (targetSessionID && canAdopt()) {
      await runAccountTransition(
        () => {
          consumeAuthPortalReturnPending()
          setActiveAccountSession(targetSessionID)
          resetAccountScopedState()
        },
        canAdopt,
        () =>
          (portalReturn || getActiveAccountID() === DEFAULT_ACCOUNT_ID) &&
          !getActiveAuth().currentUser
      )
    } else if (
      portalReturn &&
      (getActiveAuth().currentUser || user() || !shared.userID)
    ) {
      consumeAuthPortalReturnPending()
    }
  }

  createEffect(isLoading, (loading) => {
    if (loading) return
    void hydrateSharedAccounts()
  })

  // The desktop shell scopes its device key and pairings to this account.
  createEffect(
    () => (isLoading() ? undefined : (user()?.uid ?? null)),
    (uid) => {
      if (uid !== undefined) declareDesktopAccount(uid)
    }
  )

  createEffect(
    () => (isLoading() ? undefined : (user()?.uid ?? "")),
    (uid) => {
      if (uid === undefined) return
      const accounts = listAccountSessions().map((account) => account.uid)
      settleUnownedTweetDrafts(uid, accounts)
      settleUnownedGenUIDrafts(uid, accounts)
    }
  )

  // Locked subjects lock again whenever the signed-in account changes.
  createEffect(
    () => (isLoading() ? undefined : (user()?.uid ?? null)),
    (uid) => {
      if (uid !== undefined) syncSubjectUnlockAccount(uid ?? undefined)
    }
  )

  createEffect(user, (currentUser) => {
    if (!currentUser || !Capacitor.isNativePlatform()) return

    revenueCatPurchases()
      .then(({ initRevenueCatPurchases }) =>
        initRevenueCatPurchases(currentUser.uid, currentUser.email)
      )
      .catch((err) => {
        console.warn("[RevenueCat] Unable to initialize purchases", err)
      })
  })

  const resetAccountScopedState = (
    options: {
      activeAccountChanged?: boolean
      /** Keep the subject unlock while the active account stays the same. */
      preserveSubjectUnlock?: boolean
    } = {}
  ) => {
    setAccountScopedStateVersion((version) => version + 1)
    // Reset the Memories KG selection so an app-KG alias from the previous
    // session can't carry into the next user's session (wrong ?kg= / data).
    setActiveGraphAlias("main")
    // A not-yet-created thread names one of the active account's agents.
    // Drop it only when the active account changes: carried over, the next
    // account's composer would target it, but removing some other saved
    // account says nothing about the one still in use.
    if (options.activeAccountChanged !== false) {
      // An unlock of locked subjects belongs to the account that unlocked.
      if (!options.preserveSubjectUnlock) clearSubjectUnlock()
      clearPendingAgentThread()
      resetChatEmotes()
      resetChatProgress()
      resetBackgroundTaskStatus()
    }
  }

  const nobodyIsSignedIn = () =>
    listAccountSessions().length === 0 && !getActiveAuth().currentUser

  /** Let go of what this device keeps for an account whose session ended. */
  const forgetAccountHere = (uid: string, unsavedWork: UnsavedWork) => {
    forgetSurfaceDrafts(uid)
    forgetAccountDrafts(uid)
    void deleteRecordingsForUser(uid)
    forgetWakeWordPreference(uid)
    clearMainFeedSnapshot(uid)
    clearAgentsHomeSnapshot(uid)
    clearTermsConsentSnapshot(uid)
    forgetAccountStorage(uid, unsavedWork)
    forgetAccountQueries(uid)
  }

  /**
   * However the last account left, the device ends up the same. Returns whether
   * that was the last one. Settings, and drafts nobody registered, stay when a
   * session ended without the person asking.
   */
  const clearDeviceIfNobodyIsLeft = (unsavedWork: UnsavedWork): boolean => {
    if (!nobodyIsSignedIn()) return false
    if (unsavedWork !== "keep") clearLogoutStorage()
    clearQueryCaches()
    return true
  }

  /**
   * The desktop shell's own sign-ins (provider cookies, chat apps, Plaid, X,
   * Instagram and its scheduled posts). Never throws: leaving has to finish.
   */
  const clearDesktopSession = async () => {
    await window.dittoDesktop
      ?.clearAuthSession()
      .catch((err: unknown) =>
        console.warn("[desktop] could not clear auth session", err)
      )
  }

  const resetNativeAuthSession = async (action: string) => {
    if (!Capacitor.isNativePlatform()) return

    await FirebaseAuthentication.signOut().catch((err) => {
      console.error(`Error signing out native Firebase session ${action}:`, err)
    })
  }

  const logOutNativePurchases = async (action: string) => {
    if (!Capacitor.isNativePlatform()) return

    await revenueCatPurchases()
      .then(({ logOutRevenueCatPurchases }) => logOutRevenueCatPurchases())
      .catch((err) => {
        console.warn(`[RevenueCat] Unable to log out ${action}`, err)
      })
  }

  const unregisterNativeNotifications = async (action: string) => {
    if (!Capacitor.isNativePlatform() && !isWebPushSupported()) return
    await unregisterNativeNotificationDevice(getDeviceID()).catch((err) => {
      // Logout/account switching must still complete when the network is down.
      // The token is also deleted locally by NativeNotificationsController,
      // and an invalid-token response will eventually revoke the stale row.
      console.warn(
        `[notifications] Unable to unregister this device ${action}`,
        err
      )
    })
  }

  const addAccount = async () => {
    const attempt = ++accountTransitionAttempt
    await logOutNativePurchases("before adding account")
    // iOS/Android use a singleton Capacitor FirebaseAuthentication bridge.
    // The signed-in Ditto sessions live in named JS Firebase Auth instances, so
    // reset only the native bridge before starting another provider flow.
    await resetNativeAuthSession("before adding account")
    const originalAccountID = getActiveAccountID()
    const originalUID = getActiveAuth().currentUser?.uid ?? null
    const stillOriginal = () =>
      getActiveAccountID() === originalAccountID &&
      (getActiveAuth().currentUser?.uid ?? null) === originalUID
    await runAccountTransition(
      () => {
        beginAddAccountSession()
        // Adding an account leaves the active one in place; a cancelled or
        // failed add must not relock its subjects. A real switch to the new
        // account changes the uid, which relocks them (syncSubjectUnlockAccount).
        resetAccountScopedState({ preserveSubjectUnlock: true })
      },
      () => attempt === accountTransitionAttempt && stillOriginal(),
      stillOriginal
    )
  }

  const uidForAccount = (accountID: string) =>
    listAccountSessions().find((account) => account.id === accountID)?.uid ?? ""

  /**
   * The slot to activate for a saved account. The registry outlives Firebase
   * sessions, so a listed account can point at a slot with nobody in it;
   * activating that slot would leave the user signed out with the account
   * silently gone from the list. Restore it from the shared HeyDitto session
   * when the browser still holds one, otherwise say so.
   */
  const liveAccountSlot = async (accountID: string): Promise<string> => {
    const account = listAccountSessions().find(
      (candidate) => candidate.id === accountID
    )
    if (!account) return accountID
    if (await restoreAccountSessionUser(accountID)) return accountID

    const customToken = await requestHandoff(account.uid)
    if (customToken) {
      // Registering the restored slot replaces the stale entry (same uid). A
      // failed redemption is usually the network, so it surfaces as a
      // retryable error rather than an ended session.
      return (await hydrateAccountSession(customToken)).id
    }

    // The entry stays: requestHandoff also answers null when the network is
    // down, so this is not proof the account is gone for good, and signing
    // back in to it replaces the entry anyway.
    throw new AccountSessionEndedError(account)
  }

  const switchAccount = async (accountID: string) => {
    // A no-op switch must not supersede a transition already in progress.
    if (accountID === activeAccountID()) return
    const attempt = ++accountTransitionAttempt
    const targetAccountID = await liveAccountSlot(accountID)
    await unregisterNativeNotifications("before account switch")
    await logOutNativePurchases("before account switch")
    await resetNativeAuthSession("before account switch")
    const originalAccountID = getActiveAccountID()
    const originalUID = getActiveAuth().currentUser?.uid ?? null
    const stillOriginal = () =>
      getActiveAccountID() === originalAccountID &&
      (getActiveAuth().currentUser?.uid ?? null) === originalUID
    const switched = await runAccountTransition(
      () => {
        setActiveAccountSession(targetAccountID)
        resetAccountScopedState()
        return true
      },
      () =>
        attempt === accountTransitionAttempt &&
        stillOriginal() &&
        getActiveAccountID() !== targetAccountID,
      stillOriginal
    )
    if (!switched || attempt !== accountTransitionAttempt) return
    void mirrorSwitch(uidForAccount(targetAccountID))
  }

  const removeAccount = (accountID: string) => endAccount(accountID)

  const endAccount = async (
    accountID: string,
    unsavedWork: UnsavedWork = "forget",
    knownUID = ""
  ) => {
    const attempt = ++accountTransitionAttempt
    const removingActiveAccount = accountID === activeAccountID()
    const removedUID =
      knownUID ||
      uidForAccount(accountID) ||
      (removingActiveAccount ? (user()?.uid ?? "") : "")
    // The server refuses a revoked credential. Asking anyway reports it revoked
    // again, and this device's push token is deleted locally in any case.
    const revoked = unsavedWork === "keep"
    if (removingActiveAccount) {
      if (!revoked)
        await unregisterNativeNotifications("while removing account")
      await logOutNativePurchases("while removing account")
    }
    await resetNativeAuthSession("while removing account")
    if (removingActiveAccount) {
      const originalUID = getActiveAuth().currentUser?.uid ?? null
      const stillOriginal = () =>
        getActiveAccountID() === accountID &&
        (getActiveAuth().currentUser?.uid ?? null) === originalUID
      const prepared = await runAccountTransition(
        () => {
          resetAccountScopedState()
          return true
        },
        () => attempt === accountTransitionAttempt && stillOriginal(),
        stillOriginal
      )
      // Something newer took over, such as a switch or Firebase clearing the
      // user itself. A revoked account still has to go.
      if (!prepared && !revoked) return
    }
    const abortPreparation = abortActiveAuthPreparation
    try {
      await removeAccountSession(accountID)
    } catch (error) {
      abortPreparation?.()
      throw error
    }
    forgetAccountHere(removedUID, unsavedWork)
    const workbooksGone =
      unsavedWork === "forget"
        ? withinLimit(forgetAccountWorkbooks(removedUID))
        : undefined
    if (!removingActiveAccount) {
      resetAccountScopedState({ activeAccountChanged: false })
    }
    const wasLast = clearDeviceIfNobodyIsLeft(unsavedWork)
    await workbooksGone
    await forgetDesktopAccount(removedUID)
    // It deletes scheduled posts too, which are theirs to keep if they didn't
    // ask to leave.
    if (wasLast && unsavedWork !== "keep") await clearDesktopSession()
    // Await so a reload cannot hydrate the removed account back.
    await mirrorRemove(removedUID)
  }

  const signOut = async () => {
    ++accountTransitionAttempt
    const accountID = activeAccountID()
    const signedOutUID = uidForAccount(accountID) || user()?.uid || ""

    await unregisterNativeNotifications("during sign out")
    if (Capacitor.isNativePlatform()) {
      await logOutNativePurchases("during sign out")
      await resetNativeAuthSession("during sign out")
    }

    const abortPreparation = abortActiveAuthPreparation
    try {
      await removeAccountSession(accountID)
    } catch (err) {
      abortPreparation?.()
      toast.error("Couldn't sign out. Please try again.")
      throw err
    }
    // Before any network cleanup. Unsaved spreadsheets are not deleted.
    forgetAccountHere(signedOutUID, "forget-stored")
    resetAccountScopedState()
    clearDeviceIfNobodyIsLeft("forget-stored")
    await forgetDesktopAccount(signedOutUID)
    await clearDesktopSession()
    // Await so a reload cannot hand the signed-out account back from the
    // shared roster.
    await mirrorRemove(signedOutUID)
  }

  const signOutAll = async () => {
    ++accountTransitionAttempt
    await unregisterNativeNotifications("during sign out of all accounts")
    await logOutNativePurchases("during sign out of all accounts")
    await resetNativeAuthSession("during sign out of all accounts")
    // The active user may not have reached the registry yet, but
    // removeAllAccountSessions still signs it out, so clean it up too.
    const uids = [
      ...new Set(
        [
          ...listAccountSessions().map((account) => account.uid),
          user()?.uid,
        ].filter((uid): uid is string => !!uid)
      ),
    ]
    const activeUID = user()?.uid
    const forgetLocally = (ended: string[]) => {
      for (const uid of ended) forgetAccountHere(uid, "forget-stored")
    }
    const forgetElsewhere = async (ended: string[]) => {
      for (const uid of ended) {
        await forgetDesktopAccount(uid)
        await mirrorRemove(uid)
      }
    }
    const abortPreparation = abortActiveAuthPreparation
    try {
      await removeAllAccountSessions()
    } catch (err) {
      abortPreparation?.()
      toast.error("Couldn't sign out of all accounts. Please try again.")
      // Accounts that did sign out have already left the registry, so a
      // retry could not find them: clean them up now.
      const remaining = new Set(
        [
          ...listAccountSessions().map((account) => account.uid),
          getActiveAuth().currentUser?.uid,
        ].filter((uid): uid is string => !!uid)
      )
      const activeEnded = !!activeUID && !remaining.has(activeUID)
      if (activeEnded) {
        resetAccountScopedState()
      }
      const ended = uids.filter((uid) => !remaining.has(uid))
      forgetLocally(ended)
      clearDeviceIfNobodyIsLeft("forget-stored")
      await forgetElsewhere(ended)
      if (activeEnded) await clearDesktopSession()
      throw err
    }
    forgetLocally(uids)
    clearLogoutStorage()
    clearAllMainFeedSnapshots()
    clearAllAgentsHomeSnapshots()
    clearAllTermsConsentSnapshots()
    resetAccountScopedState()
    clearQueryCaches()
    await forgetElsewhere(uids)
    await clearDesktopSession()
  }

  /**
   * Signs an account out once Firebase confirms its credential was revoked.
   *
   * The everyday cause is the user changing their password on another device:
   * from that moment this browser's token is dead, every request 401s, and
   * without this the tab keeps rendering a signed-in shell over an account it
   * can no longer reach. Firebase already revokes the session — the app's job
   * is to stop pretending otherwise.
   */
  // Every request still on its way reports it too. One sign-out is enough, and a
  // second would stop the first.
  const endingRevoked = new Set<string>()
  const handleRevokedCredential = (uid: string, error?: unknown) => {
    if (endingRevoked.has(uid)) return
    const accountID = listAccountSessions().find(
      (account) => account.uid === uid
    )?.id
    const isActiveUser = user()?.uid === uid
    if (!accountID && !isActiveUser) return
    endingRevoked.add(uid)
    toast.error(
      t(
        isBlockedAccountError(error)
          ? BLOCKED_ACCOUNT_MESSAGE
          : msg(
              "You were signed out. Your password was changed on another device."
            )
      )
    )
    void (
      // They did not ask to leave, so unsaved files wait for them here. The
      // active account may not have reached the registry yet.
      endAccount(accountID ?? activeAccountID(), "keep", uid)
        .catch((err) => console.error("Failed to remove revoked account:", err))
        .finally(() => endingRevoked.delete(uid))
    )
  }

  onCleanup(onCredentialRevoked(handleRevokedCredential))

  const getToken = async (): Promise<string | undefined> => {
    const currentUser = user()
    if (!currentUser) return undefined
    await admitPrincipal(currentUser.uid)
    return currentUser.getIdToken()
  }

  const refreshUser = () => {
    const current = getActiveAuth().currentUser
    if ((current?.uid ?? null) !== publishedUID) return
    if (current) {
      const accountID = getActiveAccountID()
      const account = listAccountSessions().find(
        (session) => session.id === accountID
      )
      if (account?.uid && account.uid !== current.uid) return
      setUser(current, { force: true })
      const storedEmail = account?.email ?? null
      syncActiveAccountSession(current, accountID)
      if (account && (current.email ?? "") !== (storedEmail ?? "")) {
        void reconcileChangedEmail(current)
      }
      return
    }
    setUser(current, { force: true })
  }

  onCleanup(
    onRestoredProfileChanged((changed) => {
      if (changed === getActiveAuth()) refreshUser()
    })
  )

  const value: AuthContextType = {
    user,
    isLoading,
    error,
    accountSessions,
    activeAccountID,
    accountScopedStateVersion,
    isCurrentPrincipal: () => {
      const observed = observedPrincipalUID()
      const current = getActiveAuth().currentUser?.uid ?? null
      return observed === current && current === (user()?.uid ?? null)
    },
    addAccount,
    switchAccount,
    removeAccount,
    signOut,
    signOutAll,
    getToken,
    refreshUser,
  }

  return <AuthContext value={value}>{props.children}</AuthContext>
}
