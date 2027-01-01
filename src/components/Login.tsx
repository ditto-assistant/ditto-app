import {
  BLOCKED_ACCOUNT_MESSAGE,
  isBlockedAccountError,
} from "@/lib/blockedAccount"
import { signupCrew } from "@/lib/crewPlan"
import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import { FirebaseError } from "firebase/app"
import {
  type AuthProvider,
  createUserWithEmailAndPassword,
  fetchSignInMethodsForEmail,
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  OAuthCredential,
  OAuthProvider,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  TwitterAuthProvider,
  type User,
} from "firebase/auth"
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle,
  ExternalLink,
  Mail,
  MailCheck,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { toast } from "@/lib/toast"
import { getCompanyInviteLinkInfo } from "@/api/companies"
import { fetchRegionAnswer } from "@/api/regionStatus"
import { confirmChatGPTLink, finishChatGPTAuth } from "@/api/chatgptAuth"
import { createUser } from "@/api/createUser"
import {
  type User as DittoUser,
  getUser,
  normalizeUserHandle,
} from "@/api/getUser"
import { updateUserName } from "@/api/updateUserName"
import { SignedInAccountsList } from "@/components/ActingAccountChooser"
import { BittensorSignInButton } from "@/components/auth/BittensorSignInButton"
import { ChatGPTSignInButton } from "@/components/auth/ChatGPTSignInButton"
import { DesktopInstantStart } from "@/components/auth/DesktopInstantStart"
import {
  EMAIL_LINK_RATE_LIMIT_COOLDOWN_S,
  EMAIL_LINK_RESEND_COOLDOWN_S,
  EmailLinkConfirm,
  EmailLinkSent,
} from "@/components/auth/EmailLinkPanels"
import { LanguageMenu } from "@/components/LanguageMenu"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PasswordInput } from "@/components/ui/password-input"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import { Wordmark } from "@/components/shell/Brand"
import RegionBlocked from "@/screens/RegionBlocked"
import "@/components/shell/auth.css"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey } from "@/hooks/useUser"
import { queryClient } from "@/lib/queryClient"
import { msg, T, useT, Var } from "@/i18n"
import { deviceFunnelIntent, deviceFunnelLabel } from "@/lib/deviceFunnel"
import { track } from "@/lib/analytics"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { withActionCodeSettingsFallback } from "@/lib/authActionCodeSettings"
import { sendBrandedVerificationEmail } from "@/lib/verificationEmail"
import {
  buildAuthPortalLoginURL,
  fetchAuthPortalRedirectEnabled,
  markAuthPortalReturnPending,
  resolveAuthPortalOrigin,
  shouldRedirectToAuthPortal,
} from "@/lib/authPortalRedirect"
import {
  SiApple,
  SiGithub,
  SiGoogle,
  SiMicrosoft,
  SiTwitter,
} from "@/lib/brand-icons"
import { listenForChromeEmailLink } from "@/lib/chromeEmailLink"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { emailInboxLinks } from "@/lib/emailInboxProviders"
import {
  beginChatGPTSignIn,
  type ChatGPTReturn,
  chatGPTSignInSupported,
  forgetChatGPTLink,
  type PendingChatGPTLink,
  readChatGPTLink,
  rememberChatGPTLink,
  takeChatGPTReturn,
} from "@/lib/chatgptSignIn"
import {
  clearPendingEmailLink,
  completeEmailLinkSignIn,
  type EmailLinkCompletion,
  emailLinkSignInAvailable,
  isEmailSignInLink,
  isSameEmail,
  mapEmailLinkError,
  mapEmailLinkSendError,
  passwordSignInAvailable,
  readPendingEmailLink,
  sendEmailSignInLink,
  stripEmailLinkParams,
} from "@/lib/emailLinkSignIn"
import {
  auth,
  getActiveAccountID,
  getActiveAuth,
  listAccountSessions,
} from "@/lib/firebase"
import { firebaseErrorCode } from "@/lib/firebaseErrors"
import {
  beginGoogleRedirectSignIn,
  completeGoogleRedirectSignIn,
  hasPendingGoogleRedirect,
  shouldFallbackGooglePopupToRedirect,
  supportsGoogleRedirectHostname,
} from "@/lib/googleAuthRedirect"
import {
  clearPendingRedirect,
  getPendingRedirect,
  setPendingRedirect,
} from "@/lib/pendingRedirect"
import {
  exchangeMicrosoftSignIn,
  microsoftAvailableInCurrentShell,
  microsoftProvider,
  parseMicrosoftHandoffPayload,
} from "@/lib/microsoftSignIn"
import {
  nativeMicrosoftIdToken,
  resetNativeAuthBridge,
} from "@/lib/authProviders"
import {
  cancelDesktopDittoSignIn,
  generateDesktopPairingCode,
  runDesktopDittoSignIn,
} from "@/lib/desktopDittoSignIn"
import { getPlatformInfo } from "@/lib/platform"
import { previewEnvironmentID } from "@/lib/previewEnvironment"
import type { WalletSignInResult } from "@/lib/bittensorSignIn"
import { cn } from "@/lib/utils"
import { makePopupOriginValidationRetryable } from "@/lib/popupOriginValidation"
import {
  firstNameFromDisplayName,
  lastNameFromDisplayName,
} from "@/lib/displayName"
import { pricingPlan } from "@/lib/pricingIntent"
import {
  campaignOfDestination,
  detectBrowserContext,
  directAcquisitionDestination,
  isGoogleDocsNotionDestination,
  onboardingDestination,
  parseOnboardingAcquisition,
} from "@/lib/onboardingIntent"
import { rememberLanding } from "@/lib/landingNote"
import { clearTermsConsentSnapshot } from "@/lib/tosConsentSnapshot"
import type { JSX } from "@solidjs/web"
import type { DittoDesktopBrowserSignInProvider } from "@/types/desktop"

type DesktopSignInMethod = DittoDesktopBrowserSignInProvider

/**
 * What the desktop browser sign-in hands back: an OAuth credential for most
 * providers, or for Microsoft the Firebase ID token of the browser's sign-in
 * (see parseMicrosoftHandoffPayload).
 */
type BrowserSignInOutcome =
  | { ok: true; credential: OAuthCredential | null }
  | { ok: true; microsoftIdToken: string | null }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

const VERIFICATION_MESSAGES = {
  DELIVERY_FAILED: msg(
    "Your account was created, but we couldn't send the verification email. Try again once the resend option is available."
  ),
  EMAIL_NOT_VERIFIED: msg("Please verify your email before signing in."),
  VERIFICATION_SENT: msg(
    "A verification email has been sent to your email address. Please verify your email and then sign in."
  ),
  VERIFICATION_RESENT: msg(
    "A new verification email has been sent. Please check your inbox and verify your email before signing in."
  ),
} as const

const EMAIL_VERIFICATION_RESEND_COOLDOWN_MS = 60_000
const EMAIL_VERIFICATION_RATE_LIMIT_COOLDOWN_MS = 5 * 60_000
type LinkProvider = "google" | "github" | "twitter" | "apple" | "microsoft"
type PendingLink = { email: string; method: LinkProvider }
const LINK_REDIRECT_KEY = "ditto:pending-provider-link"

const takeLinkRedirect = (): PendingLink | null => {
  try {
    const value = sessionStorage.getItem(LINK_REDIRECT_KEY)
    sessionStorage.removeItem(LINK_REDIRECT_KEY)
    if (!value) return null
    const pending = JSON.parse(value) as PendingLink
    return typeof pending.email === "string" &&
      ["google", "github", "twitter", "apple", "microsoft"].includes(
        pending.method
      )
      ? pending
      : null
  } catch {
    return null
  }
}

type AuthErrorDetails = {
  code?: string
  message: string
  copyText: string
}

const copyToClipboard = async (value: string) => {
  if (!(await copyTextToClipboard(value))) {
    throw new Error("Clipboard is not available on this device")
  }
}

const credentialFromProviderError = (error: FirebaseError, method: string) => {
  switch (method) {
    case "google":
      return GoogleAuthProvider.credentialFromError(error)
    case "github":
      return GithubAuthProvider.credentialFromError(error)
    case "twitter":
      return TwitterAuthProvider.credentialFromError(error)
    default:
      return OAuthProvider.credentialFromError(error)
  }
}

const isNativeAndroid = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"

const ANDROID_CERT_HASH_ERROR_MESSAGE =
  "Android social sign-in is not configured for this app signing certificate. Add this build's SHA fingerprints to the ai.omniaura.ditto Firebase Android app, download the updated google-services.json, and rebuild."

const ANDROID_CERT_HASH_DEBUG_TEXT =
  "\nandroidPackage=ai.omniaura.ditto\nfirebaseSetup=Add the APK signing certificate SHA-1 and SHA-256 fingerprints to this Firebase Android app."

const isAndroidCertHashError = (code?: string) =>
  code === "auth/invalid-cert-hash" && isNativeAndroid()

const getProviderErrorMessage = (
  code: string | undefined,
  message: string,
  fallbackMessage: string
) =>
  isAndroidCertHashError(code)
    ? ANDROID_CERT_HASH_ERROR_MESSAGE
    : message || fallbackMessage

const getProviderErrorDebugText = (code?: string) =>
  isAndroidCertHashError(code) ? ANDROID_CERT_HASH_DEBUG_TEXT : ""

type LoginFormProps = {
  /** True when the backend says this caller's region is not served. */
  checkRegionBlocked: (source: string) => Promise<boolean>
}

const LoginForm = (props: LoginFormProps) => {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const {
    user: authUser,
    isLoading: authLoading,
    signOut,
    addAccount,
    switchAccount,
    refreshUser,
  } = useAuth()
  const pendingGoogleRedirect = hasPendingGoogleRedirect()
  const emailLinkEnabled = emailLinkSignInAvailable()
  const passwordSignInEnabled = passwordSignInAvailable()
  // An opened sign-in link, captured before anything rewrites the URL. Always
  // honor a link that actually arrived here, even in an installed PWA.
  const incomingEmailLink = isEmailSignInLink(auth, window.location.href)
    ? window.location.href
    : null
  // OpenAI's answer to "Continue with ChatGPT", taken once for the same reason.
  const chatGPTReturn = takeChatGPTReturn(new URL(window.location.href))
  const linkFromRedirect = takeLinkRedirect()
  const [email, setEmail] = createSignal("")
  const previewID = previewEnvironmentID(window.location.hostname)
  const [password, setPassword] = createSignal("")
  const [retypePassword, setRetypePassword] = createSignal("")
  // Sign-up is a real route (/signup) so the landing page and docs can link
  // straight into account creation, but the mode still lives in a signal: the
  // router is mocked flat in tests and the email-signup success flow flips
  // back to sign-in without waiting on navigation. The signal seeds from the
  // entry pathname and the effect below keeps it following the URL (browser
  // back/forward between /login and /signup included).
  const [isCreatingAccount, setIsCreatingAccount] = createSignal(
    location.pathname.endsWith("/signup")
  )
  const [showPassword, setShowPassword] = createSignal(false)
  const [showRetypePassword, setShowRetypePassword] = createSignal(false)
  const [isSubmitting, setIsSubmitting] = createSignal(false)
  const [socialProviderLoading, setSocialProviderLoading] = createSignal<
    string | null
  >(pendingGoogleRedirect ? "google" : null)
  const [isResolvingGoogleRedirect, setIsResolvingGoogleRedirect] =
    createSignal(pendingGoogleRedirect)
  // The opened link stays pending until it signs in or the person backs out;
  // meanwhile the auto-redirect waits, so a session already on this device
  // cannot carry them away from it.
  const [emailLinkHref, setEmailLinkHref] = createSignal<string | null>(
    incomingEmailLink
  )
  const [isCompletingEmailLink, setIsCompletingEmailLink] = createSignal(
    incomingEmailLink !== null
  )
  // Opened where the address was not stored (another device or browser).
  const [emailLinkNeedsEmail, setEmailLinkNeedsEmail] = createSignal(false)
  const [isCompletingChatGPT, setIsCompletingChatGPT] = createSignal(
    chatGPTReturn?.kind === "approved"
  )
  // An approved ChatGPT account whose email already has a Ditto account. It is
  // connected once the person signs in to that account, never on email alone.
  const [chatGPTLink, setChatGPTLink] = createSignal<PendingChatGPTLink | null>(
    readChatGPTLink()
  )
  const [emailLinkSentTo, setEmailLinkSentTo] = createSignal("")
  const [emailLinkSentFor, setEmailLinkSentFor] = createSignal<
    "signup" | "signin"
  >("signin")
  // Web and installed PWAs use passwordless sign-up exclusively; only shells
  // that cannot receive email links fall back to password sign-up.
  const usePasswordSignup = () => !emailLinkEnabled
  const emailLinkScreen = () =>
    emailLinkHref() !== null || emailLinkSentTo() !== ""
  // Desktop instant start between pressing it and its session arriving.
  const [instantStartRunning, setInstantStartRunning] = createSignal(false)
  const [desktopAuthCode, setDesktopAuthCode] = createSignal<string | null>(
    null
  )
  const [desktopAuthLoading, setDesktopAuthLoading] = createSignal(false)
  let desktopAuthRunId = 0
  let desktopAuthAbort: AbortController | null = null
  const useSingleButtonDesktopAuth = () =>
    getPlatformInfo().isDesktopApp &&
    typeof window.dittoDesktop?.auth?.dittoSignIn === "function"
  const isAuthBusy = () =>
    isSubmitting() ||
    instantStartRunning() ||
    desktopAuthLoading() ||
    socialProviderLoading() !== null ||
    isResolvingGoogleRedirect() ||
    isCompletingEmailLink() ||
    isCompletingChatGPT()

  const signOutIfActiveUser = async (uid: string) => {
    // Only sign out if this stale/cancelled run's user is still the active
    // Firebase user; never sign out a newer sign-in or saved-account switch
    // that completed in the meantime.
    if (getActiveAuth().currentUser?.uid === uid) {
      await signOut().catch(() => undefined)
    }
  }

  const handleDesktopDittoSignIn = async () => {
    if (isAuthBusy()) return
    const run = ++desktopAuthRunId
    desktopAuthAbort?.abort()
    const abort = new AbortController()
    desktopAuthAbort = abort
    const code = generateDesktopPairingCode()
    setDesktopAuthCode(code)
    setDesktopAuthLoading(true)
    let establishedUid: string | null = null
    try {
      const outcome = await runDesktopDittoSignIn(code)
      if (run !== desktopAuthRunId || abort.signal.aborted) {
        abort.abort()
        if (outcome.ok) {
          await signOutIfActiveUser(outcome.user.uid)
        }
        return
      }
      if (outcome.ok) {
        establishedUid = outcome.user.uid
        await handlePostSocialSignIn(outcome.user, "ditto_auth", undefined, {
          signal: abort.signal,
        })
      } else if (outcome.code !== "cancelled") {
        toast.error(
          outcome.code === "blocked"
            ? t(BLOCKED_ACCOUNT_MESSAGE)
            : outcome.code === "timeout"
              ? t(msg("Sign-in timed out. Try again."))
              : t(msg("Could not complete sign-in in your browser. Try again."))
        )
      }
    } catch {
      if (run !== desktopAuthRunId || abort.signal.aborted) return
      if (establishedUid) {
        await signOutIfActiveUser(establishedUid)
      }
      toast.error(
        t(msg("Could not complete sign-in in your browser. Try again."))
      )
    } finally {
      if (run === desktopAuthRunId) {
        desktopAuthAbort = null
        setDesktopAuthLoading(false)
        setDesktopAuthCode(null)
      }
    }
  }
  const [verificationMessage, setVerificationMessage] = createSignal("")
  const [createdAccountEmail, setCreatedAccountEmail] = createSignal("")
  const [showTOS, setShowTOS] = createSignal(false)
  const [isViewingTOS, setIsViewingTOS] = createSignal(false)
  const [isPasswordReset, setIsPasswordReset] = createSignal(false)
  const [resetEmailSent, setResetEmailSent] = createSignal(false)
  const [resendingVerification, setResendingVerification] = createSignal(false)
  const [verificationResendCoolingDown, setVerificationResendCoolingDown] =
    createSignal(false)
  const [verificationResendCooldownLabel, setVerificationResendCooldownLabel] =
    createSignal(t(msg("Try again in a minute")))
  const [pendingCred, setPendingCred] = createSignal<OAuthCredential | null>(
    null
  )
  const [pendingLink, setPendingLink] = createSignal<PendingLink | null>(
    pendingGoogleRedirect ? linkFromRedirect : null
  )
  const [linkMethods, setLinkMethods] = createSignal<string[]>([])
  const [linkEmailMode, setLinkEmailMode] = createSignal(false)
  const [linkAccountMismatch, setLinkAccountMismatch] = createSignal(false)
  const [microsoftLinkUser, setMicrosoftLinkUser] = createSignal<User | null>(
    null
  )
  const [isLinkingMicrosoft, setIsLinkingMicrosoft] = createSignal(false)
  const [authReasonShown, setAuthReasonShown] = createSignal(false)
  const [searchParams, setSearchParams] = useSearchParams<{
    redirect?: string
    next?: string
    authReason?: string
    method?: string
  }>()
  // Snapshot the post-login destination ONCE at mount. searchParams is reactive
  // and is cleared the instant we navigate away from /login. Two call sites
  // navigate(redirectTo()) after sign-in — the auth createEffect and the social
  // handler (which navigates only AFTER an awaited getUser()). Whichever runs
  // second would re-read the now-empty `redirect` as "/" and bounce the user
  // home, silently dropping an in-progress OAuth / cursor-mcp flow. Capturing it
  // up front makes every navigate target the original destination.
  // `next` is accepted as an alias for `redirect` so externally-documented URLs
  // like /login?next=/mcp/newkey work without changes here.
  //
  // Email links already carry the destination. Never recover campaign
  // credit from a different tab's pending invite or older client.
  const explicitDestination = searchParams.redirect ?? searchParams.next
  const pendingDestination = getPendingRedirect(
    pendingGoogleRedirect || chatGPTReturn !== null
  )
  const directAcquisition =
    !explicitDestination && location.pathname.startsWith("/signup")
      ? directAcquisitionDestination(
          new URLSearchParams(window.location.search)
        )
      : ""
  if (
    explicitDestination &&
    !campaignOfDestination(explicitDestination).utm_campaign
  )
    setPendingRedirect(explicitDestination)
  const postLoginDestination =
    explicitDestination || directAcquisition || pendingDestination || "/"
  // A brand-new account lands in the app itself: HomeScreen's gate opens the
  // one welcome modal (which also collects the Terms). Deep links (templates,
  // invites, device claims) keep their destination and are asked for the terms
  // there if needed.
  const redirectTo = (): string => postLoginDestination
  /** Every completed sign-in leaves through here, so the saved destination is
   * used once and can't send the next account to it. */
  const enterApp = () => {
    clearPendingRedirect()
    navigate(redirectTo())
  }
  // An ad visitor's campaign tags ride inside the destination; analytics
  // counts sign-up views, completions, and auth failures per ad (DITTO-2748),
  // including whether auth ran in X's in-app WebView. Ids only.
  const crew = signupCrew(postLoginDestination)
  const reviewPlan = pricingPlan(postLoginDestination)
  const campaign = campaignOfDestination(postLoginDestination)
  // Firebase session changes are broadcast to idle tabs. Only the tab
  // completing authentication may route this UID through its campaign.
  let authenticatedHere: string | undefined
  const claimCampaign = (user: User, newAccount = false) => {
    authenticatedHere = user.uid
    if (!newAccount || (!campaign.utm_campaign && !crew)) return
    // The account switch can unmount /onboarding before its query settles.
    // Stage only allowlisted fields. Sending still waits for both consents.
    const url = new URL(postLoginDestination, window.location.origin)
    rememberLanding(user.uid, parseOnboardingAcquisition(url.searchParams))
  }
  const browserContext = detectBrowserContext()
  // /login and /signup share this form, so a switch between them is a new view.
  createEffect(
    () => (location.pathname.startsWith("/signup") ? "signup" : "login"),
    (mode) => {
      // A verification link mounts /login to finish an existing attempt.
      // The automatic callback is not another visit to the signup form.
      if (campaign.utm_campaign && !incomingEmailLink) {
        track("campaign_signup_view", {
          ...campaign,
          browser_context: browserContext,
          mode,
        })
      }
    }
  )

  // When the post-login destination is a company invite link, surface the
  // company name so the page reads "Create an account to join {company}". Public
  // lookup (no auth needed) — the user may not have an account yet.
  const joinToken = createMemo(() => {
    const m = postLoginDestination.match(/\/companies\/join\/([^/?#]+)/)
    return m ? decodeURIComponent(m[1]) : ""
  })
  const joinCompanyInfo = createMemo(() => {
    const token = joinToken()
    if (!token) return null
    return getCompanyInviteLinkInfo(token).then(
      (result) => result.ok ?? null,
      () => null
    )
  })
  const joinCompanyName = createMemo(() => {
    const i = joinCompanyInfo()
    if (!i) return ""
    return i.companyName || (i.companySlug ? `@${i.companySlug}` : "")
  })

  // When the CLI sent the user here (destination /device?…&intent=claude), say
  // what they are about to connect so the card reads "Create an account to
  // connect Claude Code" instead of a generic sign-in. Pure string parsing —
  // the device code itself is only looked up once they are signed in.
  const cliConnectLabel = createMemo(() =>
    deviceFunnelLabel(postLoginDestination)
  )
  // An MCP connection's link_account sends the account to add here first.
  const accountLink = createMemo(
    () => deviceFunnelIntent(postLoginDestination) === "mcp_link"
  )
  const templateSignup = createMemo(() =>
    isGoogleDocsNotionDestination(postLoginDestination)
  )

  let verificationResendCooldownTimeout:
    | ReturnType<typeof setTimeout>
    | undefined

  const startVerificationResendCooldown = (
    cooldownMs = EMAIL_VERIFICATION_RESEND_COOLDOWN_MS,
    label = t(msg("Try again in a minute"))
  ) => {
    setVerificationResendCooldownLabel(label)
    setVerificationResendCoolingDown(true)
    if (verificationResendCooldownTimeout) {
      clearTimeout(verificationResendCooldownTimeout)
    }
    verificationResendCooldownTimeout = setTimeout(() => {
      setVerificationResendCoolingDown(false)
      verificationResendCooldownTimeout = undefined
    }, cooldownMs)
  }

  onCleanup(() => {
    if (verificationResendCooldownTimeout) {
      clearTimeout(verificationResendCooldownTimeout)
    }
  })

  const sendVerificationEmail = async (targetUser: User) => {
    let redirect: string | undefined
    if (campaign.utm_campaign) {
      // Carry the template through verification, without sharing campaign
      // credit via the next bare login on this browser.
      const params = new URL(postLoginDestination, window.location.origin)
        .searchParams
      for (const key of Array.from(params.keys())) {
        if (key.startsWith("utm_")) params.delete(key)
      }
      redirect = onboardingDestination(params)
    }
    await sendBrandedVerificationEmail(targetUser, redirect)
    startVerificationResendCooldown()
  }

  const verificationResendDisabled = () =>
    resendingVerification() || verificationResendCoolingDown()

  const verificationResendButtonLabel = (defaultLabel: string) =>
    resendingVerification()
      ? t(msg("Sending..."))
      : verificationResendCoolingDown()
        ? verificationResendCooldownLabel()
        : defaultLabel

  // The slide animation is reserved for the picker ↔ email-form exchange
  // inside create-account. A sign-in ↔ create-account flip must swap the card
  // instantly — the form collapsible would otherwise visibly slide shut while
  // the picker pops in, a layout jump on what should be a clean swap. The
  // double rAF re-enables transitions only after the swapped layout painted.
  const [suppressAnimation, setSuppressAnimation] = createSignal(false)
  const swapInstantly = (apply: () => void) => {
    setSuppressAnimation(true)
    apply()
    requestAnimationFrame(() =>
      requestAnimationFrame(() => setSuppressAnimation(false))
    )
  }

  // Follow the URL after mount too, so browser back/forward between /login
  // and /signup flips the form. Both paths resolve to this same route entry
  // (path={["/login", "/signup"]}), so the component stays mounted and only
  // the mode changes.
  createEffect(
    () => location.pathname.endsWith("/signup"),
    (creating) => {
      if (creating === untrack(isCreatingAccount)) return
      swapInstantly(() => setIsCreatingAccount(creating))
    }
  )

  // Create-account leads with the one-tap providers; the email form hides
  // behind an "Email" option so the card stays short. The choice lives in
  // ?method=email so it survives reloads and the browser back button, but the
  // signal drives the render for an instant flip (same pattern as the mode).
  const [emailSignupMode, setEmailSignupMode] = createSignal(
    searchParams.method === "email"
  )
  createEffect(
    () => searchParams.method === "email",
    (emailMode) => {
      setEmailSignupMode(emailMode)
    }
  )
  const enterEmailSignup = () => {
    setEmailSignupMode(true)
    setSearchParams({ method: "email" })
  }
  const exitEmailSignup = () => {
    setEmailSignupMode(false)
    setSearchParams({ method: undefined })
  }

  // Swap between sign-in and create-account. Sets the signal for an instant
  // flip and navigates so the URL matches the mode (preserving ?redirect= and
  // friends for the post-auth bounce, but dropping the signup-only ?method=).
  const switchMode = (mode: "signin" | "signup") => {
    setVerificationMessage("")
    setEmailLinkSentTo("")
    swapInstantly(() => {
      setIsCreatingAccount(mode === "signup")
      setEmailSignupMode(false)
    })
    const params = new URLSearchParams(location.search)
    params.delete("method")
    const search = params.toString()
    navigate(
      (mode === "signup" ? "/signup" : "/login") + (search ? `?${search}` : "")
    )
  }

  createEffect(
    () => ({
      user: authUser(),
      busy:
        isResolvingGoogleRedirect() ||
        isSubmitting() ||
        socialProviderLoading() !== null ||
        emailLinkHref() !== null ||
        isCompletingEmailLink() ||
        isCompletingChatGPT() ||
        showTOS() ||
        pendingLink() !== null ||
        microsoftLinkUser() !== null,
      connectsChatGPT: chatGPTLink() !== null,
      redirect: redirectTo(),
    }),
    ({ user, busy, connectsChatGPT, redirect }) => {
      if (busy) return
      if (canAccessAuthenticatedRoutes(user)) {
        if (connectsChatGPT) {
          // Signing in here answered the notice. A session that was already
          // open did not, so that person is asked first.
          if (authenticatedHere === user?.uid) void connectChatGPT()
          return
        }
        // Intent is being honored now — drop the stashed copy so it can't hijack a
        // later unrelated sign-in.
        clearPendingRedirect()
        if (campaign.utm_campaign && authenticatedHere !== user?.uid) {
          navigate("/")
          return
        }
        navigate(redirect)
      }
    }
  )

  // Flagged browser-only redirect to auth.heyditto.ai: keeps app.heyditto.ai/login
  // intact for native iOS/Android, desktop, simulator, incoming email links,
  // and fallback whenever the global `web_auth_portal_redirect` flag is off.
  let portalRedirectChecked = false
  createEffect(
    () => ({
      loading: authLoading?.() ?? false,
      authenticated: canAccessAuthenticatedRoutes(authUser()),
      pathname: location.pathname,
      search: location.search,
    }),
    ({ loading, authenticated, pathname, search }) => {
      if (loading || portalRedirectChecked) return
      const origin = window.location.origin
      if (
        !shouldRedirectToAuthPortal({
          locationOrigin: origin,
          search,
          hasIncomingEmailLink:
            incomingEmailLink !== null || chatGPTReturn !== null,
          hasPendingGoogleRedirect: pendingGoogleRedirect,
          isAuthenticated: authenticated,
        })
      ) {
        return
      }
      const authOrigin = resolveAuthPortalOrigin(origin)
      if (!authOrigin) return
      portalRedirectChecked = true
      void fetchAuthPortalRedirectEnabled().then((enabled) => {
        if (!enabled) {
          portalRedirectChecked = false
          return
        }
        if ((authLoading?.() ?? false) || isAuthBusy()) {
          portalRedirectChecked = false
          return
        }
        if (canAccessAuthenticatedRoutes(authUser())) {
          portalRedirectChecked = false
          return
        }
        const params = new URLSearchParams(search)
        markAuthPortalReturnPending()
        window.location.replace(
          buildAuthPortalLoginURL({
            authOrigin,
            pathname,
            appReturn: redirectTo(),
            add: params.get("add") === "1",
            method: params.get("method") === "email" ? "email" : undefined,
          })
        )
      })
    }
  )

  createEffect(
    () => searchParams.authReason,
    (reason) => {
      if (authReasonShown()) return
      if (reason !== "email-verification-required") return
      setAuthReasonShown(true)
      setVerificationMessage(VERIFICATION_MESSAGES.EMAIL_NOT_VERIFIED)
    }
  )

  const handleSignIn = async (e?: Event) => {
    if (e) e.preventDefault()
    if (isAuthBusy()) return
    setIsSubmitting(true)
    try {
      const userCredential = await signInWithEmailAndPassword(
        auth,
        email(),
        password()
      )
      const user = userCredential.user

      if (!user.emailVerified) {
        setVerificationMessage(VERIFICATION_MESSAGES.EMAIL_NOT_VERIFIED)
        return
      }
      claimCampaign(user)
      await prepareProviderLink(user)

      track("login", {
        method: "email",
        browser_context: browserContext,
        ...campaign,
      })
      // The navigation will be handled by the createEffect hook
    } catch (error) {
      console.error("Error signing in:", error)
      toast.error(
        t(
          isBlockedAccountError(error)
            ? BLOCKED_ACCOUNT_MESSAGE
            : msg("Invalid email or password. Please try again.")
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignUp = async () => {
    // This is called after TOS acceptance, so just finish the signup process
    try {
      // Switch back to sign-in mode and clear fields after successful signup
      switchMode("signin")
      setVerificationMessage(VERIFICATION_MESSAGES.VERIFICATION_SENT)
      setEmail("")
      setPassword("")
      setRetypePassword("")
    } catch (error) {
      console.error("Error completing signup:", error)
      toast.error(t(msg("Error completing signup. Please try again.")))
    }
  }

  const handleBackToLoginAfterSignup = async () => {
    const signupEmail = createdAccountEmail()
    const currentUser = authUser() ?? auth.currentUser
    if (
      currentUser &&
      !currentUser.emailVerified &&
      currentUser.email === signupEmail
    ) {
      try {
        await signOut()
      } catch (error) {
        console.error("Error signing out unverified signup session:", error)
      }
    }

    setCreatedAccountEmail("")
    switchMode("signin")
    setIsPasswordReset(false)
    setResetEmailSent(false)
    setEmail(signupEmail)
    setPassword("")
    setRetypePassword("")
    setVerificationMessage("")
  }

  // onAuthStateChanged prefetches GET /api/v2/users/{uid} immediately upon
  // sign-in, which can race ahead of POST /api/v2/users and cache the blank
  // middleware-created profile for USER_PROFILE_STALE_TIME_MS. Cancel any
  // stale in-flight fetch, patch the cached name immediately, and revalidate.
  const refreshCachedUserProfile = async (
    uid: string,
    savedFirstName: string,
    savedLastName: string
  ) => {
    const key = userQueryKey(uid)
    await queryClient.cancelQueries({ queryKey: key })
    if (savedFirstName || savedLastName) {
      queryClient.setQueryData<DittoUser>(key, (current) =>
        current
          ? {
              ...current,
              ...(savedFirstName ? { firstName: savedFirstName } : {}),
              ...(savedLastName ? { lastName: savedLastName } : {}),
            }
          : current
      )
    }
    void queryClient.invalidateQueries({ queryKey: key })
  }

  // Shared post-signin logic for social providers and email links. `names`
  // come from sign-up links sent while the form still asked for them.
  // `newAccount` is the auth/server answer for sign-ins whose users row the
  // backend already created (AirdropMiddleware, UpsertUserEmailVerified, or
  // Bittensor wallet), where getUser returns 200 and cannot tell on its own.
  // `signal` (Desktop instant start's cancel) aborted before the sign-in is
  // used signs it out instead.
  const handlePostSocialSignIn = async (
    user: User,
    method: string,
    names?: { firstName?: string; lastName?: string },
    options?: {
      newAccount?: boolean
      signal?: AbortSignal
      pendingLink?: PendingLink | null
    }
  ) => {
    if (options?.signal?.aborted) {
      await signOutIfActiveUser(user.uid)
      return
    }
    const pending = options?.pendingLink ?? pendingLink()
    // Link any pending credential from a previous account-exists error. An
    // email link never consumes one: that sign-in did not start the link.
    const cred = pending || method === "email_link" ? null : pendingCred()
    if (cred) {
      try {
        await linkWithCredential(user, cred)
      } catch (linkError) {
        if (
          !(linkError instanceof FirebaseError) ||
          linkError.code !== "auth/provider-already-linked"
        ) {
          console.error("Error linking credential:", linkError)
        }
      }
      setPendingCred(null)
    }
    if (pending && !matchesPendingLink(user, pending)) {
      await prepareProviderLink(user, pending)
      return
    }

    authenticatedHere = user.uid
    if (options?.newAccount) claimCampaign(user, true)
    const userResult = await getUser()
    if (pending && !matchesPendingLink(user, pending)) {
      await prepareProviderLink(user, pending)
      return
    }
    const existingProfile = userResult.ok
    const isNewUser =
      options?.newAccount ?? (userResult.err !== undefined || !existingProfile)

    if (isNewUser) {
      if (!options?.newAccount) claimCampaign(user, true)
      localStorage.removeItem("hasSeenTOS")
      clearTermsConsentSnapshot(user.uid)
    }

    const email = user.email
    const firstNameToSave =
      names?.firstName?.trim() || firstNameFromDisplayName(user.displayName)
    const lastNameToSave =
      names?.lastName?.trim() || lastNameFromDisplayName(user.displayName)
    const savedFirstName = existingProfile?.firstName?.trim() ?? ""
    const savedLastName = existingProfile?.lastName?.trim() ?? ""
    const profileMissingName =
      existingProfile !== undefined && (!savedFirstName || !savedLastName)

    let createdUser = false
    if (isNewUser && email) {
      const createUserResult = await createUser({
        userID: user.uid,
        email: email,
        firstName: firstNameToSave,
        lastName: lastNameToSave,
      })
      if (createUserResult.err) {
        console.error("Error saving user to backend:", createUserResult.err)
      } else {
        createdUser = true
        await refreshCachedUserProfile(
          user.uid,
          firstNameToSave,
          lastNameToSave
        )
      }
    }

    if (
      !createdUser &&
      (profileMissingName || (isNewUser && !email && Boolean(firstNameToSave)))
    ) {
      // AirdropMiddleware creates the users row on GET /api/v2/users/{uid}
      // before handlePostSocialSignIn runs, and an existing Firebase account
      // (e.g. an unverified password signup replaced by an email link) is not
      // reported as isNewUser. Fill any blank field atomically via
      // onlyIfEmpty while preserving already-saved names and without
      // re-running signup provisioning. Also falls back here if createUser
      // fails on an existing blank row or for email-less new accounts.
      const fillsFirstName = !savedFirstName && Boolean(firstNameToSave)
      const fillsLastName = !savedLastName && Boolean(lastNameToSave)
      const firstName = savedFirstName || firstNameToSave
      const lastName = savedLastName || lastNameToSave
      if ((fillsFirstName || fillsLastName) && firstName) {
        const updateResult = await updateUserName(
          {
            firstName,
            lastName,
            onlyIfEmpty: true,
          },
          { expectedUserID: user.uid }
        )
        if (updateResult.err) {
          console.error("Error saving user name to backend:", updateResult.err)
        } else if (updateResult.ok) {
          const key = userQueryKey(user.uid)
          await queryClient.cancelQueries({ queryKey: key })
          const current = queryClient.getQueryData<{
            firstName?: string
            lastName?: string
          }>(key)
          const updated = normalizeUserHandle(updateResult.ok)
          queryClient.setQueryData(
            key,
            current
              ? {
                  ...updated,
                  ...current,
                  firstName: current.firstName?.trim()
                    ? current.firstName
                    : updated.firstName,
                  lastName: current.lastName?.trim()
                    ? current.lastName
                    : updated.lastName,
                }
              : updated
          )
        }
      }
    }

    if (options?.signal?.aborted) {
      await signOutIfActiveUser(user.uid)
      return
    }
    const linkInProgress = await prepareProviderLink(user, pending)
    if (options?.signal?.aborted) {
      await signOutIfActiveUser(user.uid)
      return
    }
    track(isNewUser ? "signup_completed" : "login", {
      method,
      browser_context: browserContext,
      ...campaign,
    })
    // No Terms pop-up here: the welcome modal in the app asks for them.
    if (linkInProgress) return
    await connectChatGPT()
    enterApp()
  }

  const dropChatGPTLink = () => {
    forgetChatGPTLink()
    setChatGPTLink(null)
  }

  /**
   * Connects the approved ChatGPT account to the account now signed in. The
   * backend accepts it only for the account that owns the matching email.
   */
  let connectingChatGPT = false
  const connectChatGPT = async () => {
    const link = chatGPTLink()
    if (!link || connectingChatGPT) return
    connectingChatGPT = true
    // The token works once, so a failure needs a new approval, not a retry.
    forgetChatGPTLink()
    try {
      await confirmChatGPTLink(link.mergeToken)
      toast.success(
        t(msg("ChatGPT connected. You can use it to sign in next time."))
      )
    } catch (error) {
      console.error("Error connecting ChatGPT:", error)
      toast.error(
        t(
          msg(
            "You're signed in, but ChatGPT couldn't be connected. Choose Continue with ChatGPT next time to try again."
          )
        )
      )
    } finally {
      connectingChatGPT = false
      setChatGPTLink(null)
    }
  }

  const handleChatGPTSignIn = async () => {
    if (isAuthBusy()) return
    setSocialProviderLoading("chatgpt")
    dropChatGPTLink()
    try {
      await beginChatGPTSignIn(redirectTo())
      // The browser is leaving for OpenAI; the button stays busy until it has.
    } catch (error) {
      setSocialProviderLoading(null)
      notifyChatGPTError(error)
    }
  }

  // Coming back with the browser's Back button can restore this page as it was
  // left, with every button still waiting on ChatGPT.
  const releaseChatGPTButton = (event: PageTransitionEvent) => {
    if (event.persisted && socialProviderLoading() === "chatgpt") {
      setSocialProviderLoading(null)
    }
  }
  window.addEventListener("pageshow", releaseChatGPTButton)
  onCleanup(() => window.removeEventListener("pageshow", releaseChatGPTButton))

  const notifyChatGPTError = (error: unknown) => {
    track("login_failed", {
      method: "chatgpt",
      error_code: firebaseErrorCode(error) ?? "unknown",
      browser_context: browserContext,
      ...campaign,
    })
    notifyError(error, t, {
      operation: t(msg("Couldn't sign in with ChatGPT")),
      onRetry: () => void handleChatGPTSignIn(),
      transient: true,
    })
  }

  const finishChatGPTSignIn = async (
    approved: Extract<ChatGPTReturn, { kind: "approved" }>
  ) => {
    try {
      const result = await finishChatGPTAuth({
        code: approved.code,
        state: approved.state,
        browserToken: approved.browserToken,
      })
      if (result.status === "merge_confirmation_required") {
        const link = {
          mergeToken: result.mergeToken,
          maskedEmail: result.maskedEmail ?? "",
        }
        rememberChatGPTLink(link)
        setChatGPTLink(link)
        return
      }
      // Another account open in this slot keeps its session, as with email
      // links: this sign-in gets a slot of its own.
      await getActiveAuth().authStateReady()
      const current = getActiveAuth().currentUser
      if (current && current.uid !== result.userId) await addAccount()
      const { user } = await signInWithCustomToken(
        getActiveAuth(),
        result.customToken
      )
      await handlePostSocialSignIn(user, "chatgpt", undefined, {
        newAccount: result.status === "created_and_linked",
      })
    } catch (error) {
      console.error("Error finishing Sign in with ChatGPT:", error)
      notifyChatGPTError(error)
    } finally {
      setIsCompletingChatGPT(false)
    }
  }

  onSettled(() => {
    if (!chatGPTReturn) return
    // The one-time code must not stay in the address bar or history.
    navigate("/login", { replace: true })
    if (chatGPTReturn.kind === "approved") {
      void finishChatGPTSignIn(chatGPTReturn)
    } else if (chatGPTReturn.kind === "failed") {
      notifyChatGPTError(new Error("OpenAI could not complete the sign-in"))
    } else if (chatGPTReturn.kind === "invalid") {
      toast.error(
        t(
          msg(
            "This ChatGPT sign-in expired or was started somewhere else. Choose Continue with ChatGPT to try again."
          )
        )
      )
    }
  })

  const copyAuthDebugText = async (text: string, label: string) => {
    try {
      await copyToClipboard(text)
      toast.success(t(msg("{{label}} copied to clipboard."), { label }))
    } catch (copyError) {
      console.error("Failed to copy auth debug text:", copyError)
      toast.error(
        t(msg("Couldn't copy {{label}}. Please try again."), {
          label: label.toLowerCase(),
        })
      )
    }
  }

  const getAuthErrorDetails = (
    error: unknown,
    method: string,
    fallbackMessage = t(
      msg("Error signing in with {{method}}. Please try again."),
      {
        method,
      }
    )
  ): AuthErrorDetails => {
    if (error instanceof FirebaseError) {
      const customData =
        error.customData && Object.keys(error.customData).length > 0
          ? `\ncustomData=${JSON.stringify(error.customData)}`
          : ""

      return {
        code: error.code,
        message: getProviderErrorMessage(
          error.code,
          error.message,
          fallbackMessage
        ),
        copyText:
          `provider=${method}\ncode=${error.code}\nmessage=${error.message}` +
          getProviderErrorDebugText(error.code) +
          customData,
      }
    }

    if (error instanceof Error) {
      const extendedError = error as Error & {
        code?: unknown
        details?: unknown
        nativeResult?: unknown
      }
      const code =
        typeof extendedError.code === "string"
          ? (extendedError.code ?? undefined)
          : undefined
      const details =
        typeof extendedError.details === "string" ? extendedError.details : null
      const nativeResult =
        extendedError.nativeResult !== undefined
          ? `\nnativeResult=${JSON.stringify(extendedError.nativeResult)}`
          : ""

      return {
        code,
        message: getProviderErrorMessage(code, error.message, fallbackMessage),
        copyText:
          `provider=${method}${code ? `\ncode=${code}` : ""}\nmessage=${error.message || fallbackMessage}` +
          getProviderErrorDebugText(code) +
          (details ? `\ndetails=${details}` : "") +
          nativeResult,
      }
    }

    if (typeof error === "object" && error !== null) {
      const candidate = error as {
        code?: unknown
        message?: unknown
        name?: unknown
        details?: unknown
        nativeResult?: unknown
      }
      const code =
        typeof candidate.code === "string" ? candidate.code : undefined
      const message =
        typeof candidate.message === "string"
          ? candidate.message
          : typeof candidate.name === "string"
            ? candidate.name
            : fallbackMessage
      const details =
        typeof candidate.details === "string" ? candidate.details : null
      const nativeResult =
        candidate.nativeResult !== undefined
          ? `\nnativeResult=${JSON.stringify(candidate.nativeResult)}`
          : ""

      return {
        code,
        message: getProviderErrorMessage(code, message, fallbackMessage),
        copyText:
          `provider=${method}${code ? `\ncode=${code}` : ""}\nmessage=${message}` +
          getProviderErrorDebugText(code) +
          (details ? `\ndetails=${details}` : "") +
          nativeResult,
      }
    }

    const message = typeof error === "string" ? error : fallbackMessage
    return {
      message,
      copyText: `provider=${method}\nmessage=${message}`,
    }
  }

  const showAuthErrorToast = (title: string, details: AuthErrorDetails) => {
    const description = details.code
      ? `${details.code} — ${details.message}`
      : details.message

    toast.error(title, {
      description,
      duration: 12000,
      action: {
        label: t(msg("Copy details")),
        onClick: () => {
          void copyAuthDebugText(details.copyText, t(msg("Error details")))
        },
      },
    })
  }

  const matchesPendingLink = (user: User, pending: PendingLink): boolean =>
    user.emailVerified &&
    user.email?.trim().toLowerCase() === pending.email.trim().toLowerCase() &&
    auth.currentUser?.uid === user.uid

  // A successful original sign-in is not enough if the person picked another
  // account. Bind the link offer to the email from the conflict and the UID
  // actually authenticated in this tab; never link on email alone.
  const prepareProviderLink = async (
    user: User,
    pendingOverride?: PendingLink | null
  ): Promise<boolean> => {
    const pending = pendingOverride ?? pendingLink()
    if (!pending) return false
    if (!matchesPendingLink(user, pending)) {
      setLinkAccountMismatch(true)
      return true
    }
    setLinkAccountMismatch(false)
    setMicrosoftLinkUser(user)
    const credential = pendingCred()
    setPendingCred(null)
    if (credential) {
      try {
        await linkWithCredential(user, credential)
        setPendingLink(null)
        setMicrosoftLinkUser(null)
        toast.success(t(msg("Sign-in method linked.")))
        enterApp()
      } catch (error) {
        // An expired or unusable credential can still be linked with a fresh
        // popup after a click. Never claim it succeeded on an error.
        console.error("Error linking sign-in method:", error)
      }
    }
    return true
  }

  const finishMicrosoftLink = async () => {
    const user = microsoftLinkUser()
    const pending = pendingLink()
    if (!user || !pending || isLinkingMicrosoft() || isAuthBusy()) return
    if (auth.currentUser?.uid !== user.uid) {
      setMicrosoftLinkUser(null)
      setPendingLink(null)
      setPendingCred(null)
      toast.error(
        t(
          msg(
            "Your signed-in account changed. Sign in again to link your account."
          )
        )
      )
      return
    }
    setIsLinkingMicrosoft(true)
    try {
      const provider =
        pending.method === "microsoft"
          ? microsoftProvider()
          : pending.method === "google"
            ? googleProvider()
            : pending.method === "github"
              ? new GithubAuthProvider()
              : pending.method === "twitter"
                ? new TwitterAuthProvider()
                : new OAuthProvider("apple.com")
      if (pending.method === "apple" && provider instanceof OAuthProvider) {
        provider.addScope("email")
        provider.addScope("name")
      }
      await linkWithPopup(user, provider)
      toast.success(t(msg("Sign-in method linked.")))
      setPendingLink(null)
      setMicrosoftLinkUser(null)
      enterApp()
    } catch (error) {
      console.error("Error linking sign-in method:", error)
      toast.error(
        error instanceof FirebaseError &&
          error.code === "auth/provider-already-linked"
          ? t(
              msg(
                "This account already has a sign-in method from that provider."
              )
            )
          : t(msg("Couldn't link your sign-in method. Please try again."))
      )
    } finally {
      setIsLinkingMicrosoft(false)
    }
  }

  const handleSocialSignInError = (error: unknown, method: string) => {
    // Handle account-exists-with-different-credential:
    // User tried to sign in with Provider B but already has an account
    // under Provider A with the same email. Save the pending credential
    // so it can be linked after they sign in with their existing provider.
    if (
      error instanceof FirebaseError &&
      error.code === "auth/account-exists-with-different-credential"
    ) {
      const credential = credentialFromProviderError(error, method)
      const conflictEmail =
        (error.customData?.email as string | undefined) ?? ""
      if (pendingLink()) {
        toast.error(
          t(
            msg(
              "That method couldn't sign in to your existing account. Try another method."
            )
          )
        )
        return
      }
      if (
        conflictEmail &&
        ["google", "github", "twitter", "apple", "microsoft"].includes(
          method
        ) &&
        !Capacitor.isNativePlatform() &&
        !window.dittoDesktop
      ) {
        setPendingCred(credential)
        setPendingLink({ email: conflictEmail, method: method as LinkProvider })
        setLinkAccountMismatch(false)
        setLinkEmailMode(false)
        setLinkMethods([])
        setEmail(conflictEmail)
        setIsCreatingAccount(false)
        setEmailSignupMode(false)
        void fetchSignInMethodsForEmail(auth, conflictEmail)
          .then((methods) => {
            if (
              pendingLink()?.email !== conflictEmail ||
              pendingLink()?.method !== method
            )
              return
            const supported = methods.filter(
              (value) =>
                value !== `${method}.com` &&
                [
                  "password",
                  "google.com",
                  "github.com",
                  "twitter.com",
                  "apple.com",
                  "microsoft.com",
                ].includes(value)
            )
            setLinkMethods(supported)
          })
          .catch(() => {})
        return
      }
      if (credential || method === "microsoft") {
        if (
          credential &&
          (Capacitor.isNativePlatform() || window.dittoDesktop)
        ) {
          setPendingCred(credential)
        }
        const title = conflictEmail
          ? t(msg("An account with {{email}} already exists."), {
              email: conflictEmail,
            })
          : t(msg("An account with this email already exists."))

        showAuthErrorToast(title, {
          code: error.code,
          message: t(
            msg(
              "Please sign in with your original method to link your accounts."
            )
          ),
          copyText: `provider=${method}\ncode=${error.code}\nmessage=${error.message}`,
        })
        return
      }
    }

    console.error(`Error signing in with ${method}:`, error)
    if (isBlockedAccountError(error)) {
      toast.error(t(BLOCKED_ACCOUNT_MESSAGE))
      return
    }
    const details = getAuthErrorDetails(error, method)
    track("login_failed", {
      method,
      error_code: details.code ?? "unknown",
      browser_context: browserContext,
      ...campaign,
    })
    void props.checkRegionBlocked("sign_in_failed").then((blocked) => {
      // The region page explains the failure; the provider's error would not.
      if (blocked) return
      showAuthErrorToast(
        t(msg("Error signing in with {{method}}."), { method }),
        details
      )
    })
  }

  // Only non-secret intent survives a redirect. The provider credential stays
  // in memory; after redirect a fresh popup is used to complete the link.
  const rememberLinkForRedirect = (): boolean => {
    const pending = pendingLink()
    if (!pending) return true
    try {
      sessionStorage.setItem(LINK_REDIRECT_KEY, JSON.stringify(pending))
      return true
    } catch {
      toast.error(t(msg("Choose another sign-in method to continue linking.")))
      return false
    }
  }

  const handleSocialSignIn = async (provider: AuthProvider, method: string) => {
    setSocialProviderLoading(method)
    try {
      makePopupOriginValidationRetryable(auth)
      const result = await signInWithPopup(auth, provider)
      await handlePostSocialSignIn(result.user, method)
    } catch (error) {
      if (method === "google" && shouldFallbackGooglePopupToRedirect(error)) {
        try {
          if (!rememberLinkForRedirect()) return
          await beginGoogleRedirectSignIn(provider, redirectTo())
          return
        } catch (redirectError) {
          takeLinkRedirect()
          handleSocialSignInError(redirectError, method)
          return
        }
      }
      handleSocialSignInError(error, method)
    } finally {
      setSocialProviderLoading(null)
    }
  }

  onSettled(() => {
    if (!pendingGoogleRedirect) return

    void (async () => {
      try {
        const redirectedUser = await completeGoogleRedirectSignIn(auth)
        if (!redirectedUser) {
          throw new Error("Google sign-in did not return an account.")
        }
        await handlePostSocialSignIn(redirectedUser, "google")
      } catch (error) {
        handleSocialSignInError(error, "google")
      } finally {
        setIsResolvingGoogleRedirect(false)
        setSocialProviderLoading(null)
      }
    })()
  })

  /**
   * Sends a sign-in link and switches to the "check your email" screen. Sign-up
   * asks for the address only; onboarding asks for a name (SetupNameStep).
   */
  const sendEmailLink = async (
    address: string,
    via: "signup" | "signin" | "resend"
  ): Promise<"sent" | "rate-limited" | "failed"> => {
    const trimmed = address.trim()
    if (!trimmed) {
      toast.error(t(msg("Please enter your email address.")))
      return "failed"
    }
    setIsSubmitting(true)
    try {
      const activePendingLink = pendingLink()
      const linkMethod =
        activePendingLink && isSameEmail(activePendingLink.email, trimmed)
          ? activePendingLink.method
          : undefined
      await sendEmailSignInLink(auth, trimmed, {
        returnTo:
          postLoginDestination === "/" ? undefined : postLoginDestination,
        linkMethod,
      })
      track("email_link_sent", {
        via,
        browser_context: browserContext,
        ...campaign,
      })
      if (via !== "resend") {
        setEmailLinkSentFor(via === "signup" ? "signup" : "signin")
      }
      setVerificationMessage("")
      setEmailLinkSentTo(trimmed)
      return "sent"
    } catch (error) {
      console.error("Error sending sign-in link:", error)
      track("email_link_send_failed", {
        via,
        error_code: firebaseErrorCode(error) ?? "unknown",
        browser_context: browserContext,
        ...campaign,
      })
      toast.error(t(mapEmailLinkSendError(error)))
      return firebaseErrorCode(error) === "auth/too-many-requests"
        ? "rate-limited"
        : "failed"
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleEmailLinkSignUp = async (e?: Event) => {
    if (e) e.preventDefault()
    if (isAuthBusy()) return
    await sendEmailLink(email(), "signup")
  }

  const handleEmailLinkSignIn = async (e?: Event) => {
    if (e) e.preventDefault()
    if (isAuthBusy()) return
    await sendEmailLink(email(), "signin")
  }

  const resendEmailLink = async (): Promise<number | null> => {
    const result = await sendEmailLink(emailLinkSentTo(), "resend")
    if (result === "sent") return EMAIL_LINK_RESEND_COOLDOWN_S
    if (result === "rate-limited") return EMAIL_LINK_RATE_LIMIT_COOLDOWN_S
    return null
  }

  const leaveEmailLink = () => {
    setEmailLinkHref(null)
    setEmailLinkNeedsEmail(false)
  }

  /**
   * Signs in with the opened link. A different account already signed in on
   * this device keeps its session: the link signs in to a new account slot,
   * as "Add account" would.
   */
  const finishEmailLink = async (address: string, href = emailLinkHref()) => {
    if (!href) return
    setIsCompletingEmailLink(true)
    // Set when the link signs in to a new slot, so a failed link can hand the
    // device back to the account that was active before.
    let previousAccountID: string | null = null
    let result: EmailLinkCompletion
    try {
      const current = getActiveAuth().currentUser
      if (current && !isSameEmail(current.email, address)) {
        previousAccountID = getActiveAccountID()
        await addAccount()
      }
      result = await completeEmailLinkSignIn(getActiveAuth(), address, href)
    } catch (error) {
      console.error("Error signing in with email link:", error)
      const code = firebaseErrorCode(error)
      track("login_failed", {
        method: "email_link",
        error_code: code ?? "unknown",
        browser_context: browserContext,
        ...campaign,
      })
      toast.error(
        t(
          mapEmailLinkError(
            error,
            msg("We couldn't sign you in with that link. Please try again.")
          )
        )
      )
      if (previousAccountID) {
        await switchAccount(previousAccountID).catch((switchError) =>
          console.error("Error returning to the previous account:", switchError)
        )
      }
      if (
        code === "auth/invalid-email" ||
        code === "auth/missing-email" ||
        code === "auth/user-mismatch"
      ) {
        setEmailLinkNeedsEmail(true)
      } else {
        // An expired or used link cannot be retried; send a new one from here.
        clearPendingEmailLink()
        leaveEmailLink()
        setEmail(address)
      }
      setIsCompletingEmailLink(false)
      return
    }

    // The link has signed in. A failure from here on is in the profile step,
    // not the link, so it is not reported as a failed sign-in; once this
    // settles the redirect effect still takes the person into the app.
    // Re-publish the refreshed user so route gates see emailVerified: true
    // immediately even when the link verified an already-signed-in account
    // in place (where Firebase does not re-fire onAuthStateChanged).
    const restoredPendingLink: PendingLink | undefined =
      result.linkMethod && !pendingLink()
        ? { email: address, method: result.linkMethod }
        : undefined
    if (restoredPendingLink) {
      setPendingLink(restoredPendingLink)
    }
    refreshUser?.()
    setVerificationMessage("")
    leaveEmailLink()
    try {
      if (result.outcome === "linked") {
        toast.success(t(msg("You can now sign in with links sent to email.")))
      }
      await handlePostSocialSignIn(
        result.user,
        "email_link",
        {
          firstName: result.firstName,
          lastName: result.lastName,
        },
        {
          ...(result.isNewUser ? { newAccount: true } : {}),
          pendingLink: restoredPendingLink,
        }
      )
    } catch (error) {
      console.error("Error finishing sign-in after an email link:", error)
    } finally {
      setIsCompletingEmailLink(false)
    }
  }

  onSettled(() => {
    if (!incomingEmailLink) return
    // The one-time code is a credential until it is used; keep it out of the
    // address bar, history and router state.
    navigate(stripEmailLinkParams(incomingEmailLink), { replace: true })

    void (async () => {
      try {
        // A restored session decides between signing in and linking.
        await getActiveAuth().authStateReady()
        const pending = readPendingEmailLink()
        if (pending) {
          await finishEmailLink(pending.email)
          return
        }
        setEmailLinkNeedsEmail(true)
      } catch (error) {
        console.error("Error completing the opened email link:", error)
        toast.error(
          t(
            mapEmailLinkError(
              error,
              msg("We couldn't sign you in with that link. Please try again.")
            )
          )
        )
        leaveEmailLink()
      } finally {
        setIsCompletingEmailLink(false)
      }
    })()
  })

  if (import.meta.env.MODE === "chrome-extension") {
    onCleanup(
      listenForChromeEmailLink((href) => {
        const pending = readPendingEmailLink()
        if (!pending || !isEmailSignInLink(getActiveAuth(), href)) return false
        setEmailLinkHref(href)
        void finishEmailLink(pending.email, href)
        return true
      })
    )
  }

  // When another Ditto account is already signed in on this device the user
  // is adding one, so Google must show its account chooser instead of silently
  // reusing the browser's current Google session.
  const wantsAccountChooser = () => listAccountSessions().length > 0

  const googleProvider = () => {
    const provider = new GoogleAuthProvider()
    const params: Record<string, string> = {}
    if (wantsAccountChooser() || pendingLink()) params.prompt = "select_account"
    if (Object.keys(params).length > 0) provider.setCustomParameters(params)
    return provider
  }

  // Shown on the provider button and on the browser page so the person can
  // tell the page really belongs to this sign-in.
  const [desktopPairingCode, setDesktopPairingCode] = createSignal("")

  /**
   * In the desktop app, social sign-in runs in the default browser, where the
   * person's provider session already is, rather than an embedded window that
   * starts with no cookies. The browser hands back the provider credential.
   * Desktop 3.5.3 only has the Google bridge, so other providers there keep
   * the popup. Returns false when this shell cannot do it.
   */
  const startDesktopBrowserSignIn = (method: DesktopSignInMethod): boolean => {
    const bridge = window.dittoDesktop?.auth
    // Only take over the button when the shell can also cancel the attempt;
    // otherwise a closed browser tab would leave sign-in stuck until timeout.
    const run: ((pairingCode: string) => Promise<BrowserSignInOutcome>) | null =
      bridge?.browserSignIn && bridge.cancelBrowserSignIn
        ? async (pairingCode: string) => {
            const result = await bridge.browserSignIn!({
              provider: method,
              pairingCode,
            })
            if (!result.ok) return result
            if (method === "microsoft") {
              return {
                ok: true as const,
                microsoftIdToken: parseMicrosoftHandoffPayload(
                  result.credential
                ),
              }
            }
            return {
              ok: true as const,
              credential: OAuthCredential.fromJSON(result.credential),
            }
          }
        : method === "google" &&
            bridge?.googleSignIn &&
            bridge.cancelGoogleSignIn
          ? async (pairingCode: string) => {
              const result = await bridge.googleSignIn!({ pairingCode })
              if (!result.ok) return result
              return {
                ok: true as const,
                credential: GoogleAuthProvider.credential(
                  result.idToken ?? null,
                  result.accessToken ?? null
                ),
              }
            }
          : null
    if (!run) return false

    void (async () => {
      const pairingCode = String(
        crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
      ).padStart(6, "0")
      setDesktopPairingCode(pairingCode)
      setSocialProviderLoading(`${method}-browser`)
      try {
        const result = await run(pairingCode)
        if (!result.ok) {
          if (result.code === "cancelled") return
          throw new Error(
            result.code === "timeout"
              ? "Sign-in in the browser timed out."
              : "Sign-in in the browser did not finish."
          )
        }
        if ("microsoftIdToken" in result) {
          if (!result.microsoftIdToken) {
            throw new Error("The browser returned an unreadable credential.")
          }
          const { customToken } = await exchangeMicrosoftSignIn(
            result.microsoftIdToken
          )
          const { user } = await signInWithCustomToken(auth, customToken)
          await handlePostSocialSignIn(user, method)
          return
        }
        if (!result.credential) {
          throw new Error("The browser returned an unreadable credential.")
        }
        const { user } = await signInWithCredential(auth, result.credential)
        await handlePostSocialSignIn(user, method)
      } catch (error) {
        handleSocialSignInError(error, method)
      } finally {
        setSocialProviderLoading(null)
        setDesktopPairingCode("")
      }
    })()
    return true
  }

  /** A second click while waiting on the browser cancels that attempt. */
  const cancelDesktopBrowserSignIn = (method: DesktopSignInMethod): boolean => {
    if (socialProviderLoading() !== `${method}-browser`) return false
    const bridge = window.dittoDesktop?.auth
    void (bridge?.cancelBrowserSignIn ?? bridge?.cancelGoogleSignIn)?.()
    return true
  }

  const handleGoogleSignIn = async () => {
    if (cancelDesktopBrowserSignIn("google")) return
    if (isAuthBusy()) return
    if (startDesktopBrowserSignIn("google")) return
    setSocialProviderLoading("google")
    if (Capacitor.isNativePlatform()) {
      try {
        const result = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true,
          useCredentialManager: isNativeAndroid() ? false : undefined,
          customParameters: wantsAccountChooser()
            ? [{ key: "prompt", value: "select_account" }]
            : undefined,
        })
        const idToken = result.credential?.idToken?.trim()
        const accessToken = result.credential?.accessToken?.trim()

        if (!idToken && !accessToken) {
          const missingTokenError = new Error(
            "Google sign-in failed: native result did not include a Google auth token."
          ) as Error & {
            details: string
            nativeResult: unknown
          }
          missingTokenError.details =
            "The native Google flow completed, but the returned credential could not be bridged into the Firebase JS SDK."
          missingTokenError.nativeResult = result
          throw missingTokenError
        }

        const credential = GoogleAuthProvider.credential(idToken, accessToken)
        const { user } = await signInWithCredential(auth, credential)
        await handlePostSocialSignIn(user, "google")
      } catch (error) {
        handleSocialSignInError(error, "google")
      } finally {
        setSocialProviderLoading(null)
      }
    } else {
      const provider = googleProvider()
      const { isMobile, isTablet } = getPlatformInfo()
      if (
        (isMobile || isTablet) &&
        supportsGoogleRedirectHostname(window.location.hostname)
      ) {
        try {
          if (!rememberLinkForRedirect()) return
          await beginGoogleRedirectSignIn(provider, redirectTo())
        } catch (error) {
          takeLinkRedirect()
          handleSocialSignInError(error, "google")
        } finally {
          setSocialProviderLoading(null)
        }
        return
      }

      await handleSocialSignIn(provider, "google")
    }
  }

  const handleGithubSignIn = async () => {
    if (cancelDesktopBrowserSignIn("github")) return
    if (isAuthBusy()) return
    if (startDesktopBrowserSignIn("github")) return
    setSocialProviderLoading("github")
    if (Capacitor.isNativePlatform()) {
      try {
        // GitHub is backed by Firebase's generic OAuth provider on native.
        // Unlike Google/Apple, the GitHub access token is populated after the
        // native Firebase sign-in completes, so override the global
        // skipNativeAuth=true setting for this provider and then bridge the
        // returned OAuth token into the JS Firebase session.
        const result = await FirebaseAuthentication.signInWithGithub({
          skipNativeAuth: false,
          scopes: ["user:email"],
        })
        const accessToken = result.credential?.accessToken?.trim()

        if (!accessToken) {
          const missingTokenError = new Error(
            "GitHub sign-in failed: native result did not include an OAuth access token."
          ) as Error & {
            details: string
            nativeResult: unknown
          }
          missingTokenError.details =
            "The native GitHub flow completed, but the returned credential could not be bridged into the Firebase JS SDK."
          missingTokenError.nativeResult = result
          throw missingTokenError
        }

        const credential = GithubAuthProvider.credential(accessToken)
        const { user } = await signInWithCredential(auth, credential)
        await handlePostSocialSignIn(user, "github")
      } catch (error) {
        handleSocialSignInError(error, "github")
      } finally {
        setSocialProviderLoading(null)
      }
    } else {
      await handleSocialSignIn(new GithubAuthProvider(), "github")
    }
  }

  const handleTwitterSignIn = async () => {
    if (cancelDesktopBrowserSignIn("twitter")) return
    if (isAuthBusy()) return
    if (startDesktopBrowserSignIn("twitter")) return
    setSocialProviderLoading("twitter")
    if (Capacitor.isNativePlatform()) {
      try {
        // Twitter uses OAuth 1.0a, which means the Firebase credential
        // needs BOTH the access token AND its secret — unlike Google/GitHub
        // (OAuth 2.0) which only need a single token.
        const result = await FirebaseAuthentication.signInWithTwitter()
        const accessToken = result.credential?.accessToken
        const secret = result.credential?.secret
        if (!accessToken || !secret) {
          throw new Error(
            "Twitter sign-in failed: missing access token or secret"
          )
        }
        const credential = TwitterAuthProvider.credential(accessToken, secret)
        const { user } = await signInWithCredential(auth, credential)
        await handlePostSocialSignIn(user, "twitter")
      } catch (error) {
        handleSocialSignInError(error, "twitter")
      } finally {
        setSocialProviderLoading(null)
      }
    } else {
      await handleSocialSignIn(new TwitterAuthProvider(), "twitter")
    }
  }

  const handleAppleSignIn = async () => {
    if (cancelDesktopBrowserSignIn("apple")) return
    if (isAuthBusy()) return
    if (startDesktopBrowserSignIn("apple")) return
    setSocialProviderLoading("apple")
    if (Capacitor.isNativePlatform()) {
      try {
        // Native iOS uses AuthenticationServices; the plugin returns an ID
        // token + nonce that Firebase consumes via signInWithCredential.
        const result = await FirebaseAuthentication.signInWithApple({
          scopes: ["email", "name"],
        })
        const idToken = result.credential?.idToken
        if (!idToken) {
          throw new Error("Apple sign-in failed: no ID token received")
        }
        const provider = new OAuthProvider("apple.com")
        const credential = provider.credential({
          idToken,
          rawNonce: result.credential?.nonce,
        })
        const { user } = await signInWithCredential(auth, credential)
        await handlePostSocialSignIn(user, "apple")
      } catch (error) {
        handleSocialSignInError(error, "apple")
      } finally {
        setSocialProviderLoading(null)
      }
    } else {
      // Web: Firebase handles the popup + nonce for us.
      const provider = new OAuthProvider("apple.com")
      provider.addScope("email")
      provider.addScope("name")
      await handleSocialSignIn(provider, "apple")
    }
  }

  /**
   * Firebase cannot take a Microsoft credential from another SDK, so the
   * native plugin signs in natively and its ID token is exchanged with the
   * backend for a custom token this app's Firebase instance signs in with.
   * The desktop shell does the same with the default browser (see
   * startDesktopBrowserSignIn); the web signs in with a popup.
   */
  const handleMicrosoftSignIn = async () => {
    if (cancelDesktopBrowserSignIn("microsoft")) return
    if (isAuthBusy()) return
    if (startDesktopBrowserSignIn("microsoft")) return
    if (!Capacitor.isNativePlatform()) {
      await handleSocialSignIn(microsoftProvider(), "microsoft")
      return
    }
    setSocialProviderLoading("microsoft")
    try {
      await resetNativeAuthBridge()
      const token = await nativeMicrosoftIdToken()
      const { customToken } = await exchangeMicrosoftSignIn(token)
      const { user } = await signInWithCustomToken(auth, customToken)
      await handlePostSocialSignIn(user, "microsoft")
    } catch (error) {
      handleSocialSignInError(error, "microsoft")
    } finally {
      // The native session was only a means to the ID token.
      await resetNativeAuthBridge()
      setSocialProviderLoading(null)
    }
  }

  /**
   * Sign in with Bittensor (DITTO-2803). The wallet flow verified a coldkey
   * signature and the backend minted a custom token for an account it already
   * created, with no email. It continues down the same post-sign-in path as
   * every provider; createUser is skipped there because there is no email.
   * Failures surface inside the wallet dialog.
   *
   * Desktop instant start passes its cancel as `signal`: aborted before the
   * sign-in, nothing signs in; aborted while Firebase signs in or the account
   * is looked up, the session is signed out again before anything uses it.
   */
  const handleBittensorSession = async (
    session: WalletSignInResult,
    method = "bittensor",
    signal?: AbortSignal
  ) => {
    if (signal?.aborted) return
    setSocialProviderLoading("bittensor")
    try {
      const { user } = await signInWithCustomToken(auth, session.customToken)
      if (signal?.aborted) {
        await signOutIfActiveUser(user.uid)
        return
      }
      // A per-tab presentation preference only. Never use it for authorization.
      try {
        sessionStorage.setItem("ditto:tao-login", user.uid)
      } catch {
        /* Storage may be disabled. */
      }
      await handlePostSocialSignIn(user, method, undefined, {
        newAccount: session.newAccount,
        signal,
      })
    } finally {
      setSocialProviderLoading(null)
    }
  }

  // Older desktop shells reject providers they do not know, so Microsoft only
  // appears in a shell that lists it.
  const microsoftSignInAvailable = () => {
    return microsoftAvailableInCurrentShell()
  }

  // Sign-in provider order by platform:
  // - Mac OS / iOS: Apple first (native platform ecosystem)
  // - Android / default: Google first
  // - X and GitHub always come after the primary pair, with X above GitHub
  // - Microsoft comes last
  // Platform info is cached for the session, so compute once at render time.
  const { isIOS, isMac } = getPlatformInfo()
  // The "or continue with" divider above already provides that context,
  // so the visible label is just the provider name. `ariaLabel` keeps the
  // full intent available to screen readers that jump straight to the button.
  const appleOption = {
    icon: SiApple,
    label: "Apple",
    ariaLabel: t(msg("Continue with Apple")),
    loadingKey: "apple",
    onClick: handleAppleSignIn,
  }
  const googleOption = {
    icon: SiGoogle,
    label: "Google",
    ariaLabel: t(msg("Continue with Google")),
    loadingKey: "google",
    onClick: handleGoogleSignIn,
  }
  const twitterOption = {
    icon: SiTwitter,
    label: "X.com",
    ariaLabel: t(msg("Continue with X.com")),
    loadingKey: "twitter",
    onClick: handleTwitterSignIn,
  }
  const githubOption = {
    icon: SiGithub,
    label: "GitHub",
    ariaLabel: t(msg("Continue with GitHub")),
    loadingKey: "github",
    onClick: handleGithubSignIn,
  }
  const microsoftOption = {
    icon: SiMicrosoft,
    label: "Microsoft",
    ariaLabel: t(msg("Continue with Microsoft")),
    loadingKey: "microsoft",
    onClick: handleMicrosoftSignIn,
  }
  // Chrome extension MV3 builds omit Firebase's popup/redirect OAuth loaders
  // (gapi / reCAPTCHA) to satisfy Chrome Web Store remote-code policy, so
  // federated popup sign-in buttons are hidden in that build. Users sign in
  // via passwordless email links (returned via auth.heyditto.ai) or Bittensor.
  const isChromeExtension = import.meta.env.MODE === "chrome-extension"
  const signInOptions = isChromeExtension
    ? []
    : [
        ...(isIOS || isMac
          ? [appleOption, googleOption, twitterOption, githubOption]
          : [googleOption, appleOption, twitterOption, githubOption]),
        ...(microsoftSignInAvailable() ? [microsoftOption] : []),
      ]
  const hasSocialProviders =
    signInOptions.length > 0 || chatGPTSignInSupported()
  const linkProviderLabel = () => {
    switch (pendingLink()?.method) {
      case "google":
        return "Google"
      case "github":
        return "GitHub"
      case "twitter":
        return "X.com"
      case "apple":
        return "Apple"
      case "microsoft":
        return "Microsoft"
      default:
        return ""
    }
  }
  const linkChoices = () => {
    const providerIDs: Record<string, string> = {
      google: "google.com",
      github: "github.com",
      twitter: "twitter.com",
      apple: "apple.com",
      microsoft: "microsoft.com",
    }
    const methods = linkMethods()
    return signInOptions.filter(
      (option) =>
        option.loadingKey !== pendingLink()?.method &&
        (methods.length === 0 ||
          methods.includes(providerIDs[option.loadingKey]))
    )
  }

  const isWaitingOnBrowser = (loadingKey: string) =>
    socialProviderLoading() === `${loadingKey}-browser`

  // Shared renderer for the social provider buttons — used below the sign-in
  // form and at the top of the create-account picker.
  const SocialProviderList = () => (
    <>
      <For each={signInOptions}>
        {(option) => (
          <Button
            variant="outline"
            class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
            onClick={option.onClick}
            aria-label={
              isWaitingOnBrowser(option.loadingKey)
                ? t(
                    msg(
                      "Pairing code {{code}}. Finish signing in with {{label}} in your browser, or press to cancel."
                    ),
                    {
                      code: desktopPairingCode().split("").join(" "),
                      label: option.label,
                    }
                  )
                : option.ariaLabel
            }
            disabled={isAuthBusy() && !isWaitingOnBrowser(option.loadingKey)}
          >
            <Dynamic component={option.icon} class="h-4 w-4" />
            {isWaitingOnBrowser(option.loadingKey)
              ? t(msg("Code {{code}} · finish in your browser · Cancel"), {
                  code: desktopPairingCode(),
                })
              : socialProviderLoading() === option.loadingKey
                ? t(msg("Opening {{label}}..."), { label: option.label })
                : option.label}
          </Button>
        )}
      </For>
      <ChatGPTSignInButton
        disabled={isAuthBusy()}
        onSignIn={() => void handleChatGPTSignIn()}
      />
    </>
  )

  // Height-collapse wrapper (CSS grid-rows trick) so sections can slide up
  // and out — Solid's <Show> can't animate exits. Collapsed content stays
  // mounted but inert/aria-hidden, so it can't be tabbed into or read while
  // hidden and form state survives the round trip.
  const Collapsible = (props: { open: boolean; children: JSX.Element }) => (
    <div
      class={[
        "grid",
        {
          // Dropped during mode swaps so both collapsibles snap to their new
          // default states instead of sliding (see swapInstantly).
          "transition-all duration-300 ease-in-out": !suppressAnimation(),
          "[grid-template-rows:1fr] translate-y-0 opacity-100": props.open,
          "pointer-events-none [grid-template-rows:0fr] -translate-y-2 opacity-0":
            !props.open,
        },
      ]}
      aria-hidden={props.open ? "false" : "true"}
      inert={!props.open}
    >
      <div class="min-h-0 overflow-hidden">{props.children}</div>
    </div>
  )

  const handleResendVerification = async () => {
    if (verificationResendCoolingDown()) {
      toast.info(
        t(msg("Please wait before requesting another verification email."))
      )
      return
    }

    if (!auth.currentUser) {
      toast.error(t(msg("No user found. Please sign in again.")))
      return
    }

    setResendingVerification(true)
    try {
      await sendVerificationEmail(auth.currentUser)
      toast.success(t(msg("Verification email sent! Please check your inbox.")))
      setVerificationMessage(VERIFICATION_MESSAGES.VERIFICATION_RESENT)
    } catch (error) {
      console.error("Error resending verification email:", error)

      if (!(error instanceof FirebaseError)) {
        toast.error(
          t(msg("Error sending verification email. Please try again."))
        )
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/too-many-requests": msg(
          "Too many verification emails have been requested. Please try again later."
        ),
        "auth/user-token-expired": msg(
          "Session expired. Please sign in again."
        ),
        "auth/user-disabled": BLOCKED_ACCOUNT_MESSAGE,
      }

      if (error.code === "auth/too-many-requests") {
        startVerificationResendCooldown(
          typeof error.customData?.retryAfterSeconds === "number"
            ? error.customData.retryAfterSeconds * 1000
            : EMAIL_VERIFICATION_RATE_LIMIT_COOLDOWN_MS,
          t(msg("Try again later"))
        )
      }

      toast.error(
        t(
          errorMessages[error.code] ||
            msg("Error sending verification email. Please try again.")
        )
      )
    } finally {
      setResendingVerification(false)
    }
  }

  const togglePasswordVisibility = () => {
    setShowPassword(!showPassword())
  }

  const handlePasswordReset = async (e?: Event) => {
    if (e) e.preventDefault()
    if (isAuthBusy()) return
    if (!email()) {
      toast.error(t(msg("Please enter your email address.")))
      return
    }

    setIsSubmitting(true)
    try {
      await withActionCodeSettingsFallback((settings) =>
        sendPasswordResetEmail(auth, email(), settings)
      )
      setResetEmailSent(true)
      toast.success(t(msg("Password reset email sent! Check your inbox.")))
    } catch (error) {
      console.error("Error sending password reset email:", error)

      if (!(error instanceof FirebaseError)) {
        toast.error(
          t(msg("Error sending password reset email. Please try again."))
        )
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/user-not-found": msg("No account found with this email address."),
        "auth/invalid-email": msg("Please enter a valid email address."),
        "auth/too-many-requests": msg(
          "Too many attempts. Please try again later."
        ),
        "auth/user-disabled": BLOCKED_ACCOUNT_MESSAGE,
      }

      toast.error(
        t(
          errorMessages[error.code] ||
            msg("Error sending password reset email. Please try again.")
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignUpClick = async (e?: Event) => {
    if (e) e.preventDefault()
    if (isAuthBusy()) return
    const signupEmail = email().trim()
    // Validate form fields before creating account
    if (!signupEmail || !password() || !retypePassword()) {
      toast.error(t(msg("Please fill out all fields before signing up.")))
      return
    }

    if (password() !== retypePassword()) {
      toast.error(t(msg("Passwords do not match. Please try again.")))
      return
    }

    setIsSubmitting(true)
    try {
      // Create the user account first
      const userCredential = await createUserWithEmailAndPassword(
        auth,
        signupEmail,
        password()
      )
      const user = userCredential.user

      claimCampaign(user, true)
      // Save user data to backend before sending verification email so a
      // rate-limited or failed verification send cannot leave the account
      // without its row. Onboarding asks for the name (SetupNameStep).
      const createUserResult = await createUser({
        userID: user.uid,
        email: signupEmail,
        firstName: "",
        lastName: "",
      })
      if (createUserResult.err) {
        console.error("Error saving user to backend:", createUserResult.err)
        // Continue with the flow even if backend save fails
      } else {
        await refreshCachedUserProfile(user.uid, "", "")
      }

      // The account exists from here on, so a failed send must not be reported
      // as a failed signup.
      let verificationSent = false
      try {
        await sendVerificationEmail(user)
        verificationSent = true
      } catch (emailError) {
        console.error("Error sending verification email:", emailError)
        if (
          emailError instanceof FirebaseError &&
          emailError.code === "auth/too-many-requests"
        ) {
          startVerificationResendCooldown(
            typeof emailError.customData?.retryAfterSeconds === "number"
              ? emailError.customData.retryAfterSeconds * 1000
              : EMAIL_VERIFICATION_RATE_LIMIT_COOLDOWN_MS,
            t(msg("Try again later"))
          )
        }
      }

      // Track successful email signup
      track("signup_completed", {
        method: "email",
        browser_context: browserContext,
        ...campaign,
      })

      setCreatedAccountEmail(signupEmail)
      switchMode("signin")
      setPassword("")
      setRetypePassword("")
      setVerificationMessage(
        verificationSent ? "" : VERIFICATION_MESSAGES.DELIVERY_FAILED
      )
    } catch (error) {
      console.error("Error creating account:", error)
      track("signup_failed", {
        method: "email",
        error_code: firebaseErrorCode(error) ?? "unknown",
        browser_context: browserContext,
        ...campaign,
      })

      // Handle specific Firebase auth errors
      if (!(error instanceof FirebaseError)) {
        toast.error(t(msg("Error creating account. Please try again.")))
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/weak-password": msg("Password should be at least 6 characters."),
        "auth/email-already-in-use": msg(
          "An account with this email already exists."
        ),
        "auth/invalid-email": msg("Please enter a valid email address."),
      }

      toast.error(
        t(
          errorMessages[error.code] ||
            msg("Error creating account. Please try again.")
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      data-login-scroll-root
      class="auth-shell portal-scope flex h-dvh min-h-0 w-full justify-center overflow-y-auto overscroll-contain bg-background px-3 [-webkit-overflow-scrolling:touch] [touch-action:pan-y] sm:px-6"
    >
      <div class="auth-card my-auto w-full max-w-md overflow-hidden rounded-lg border border-border bg-card shadow-surface">
        <div class="auth-header relative border-b border-border bg-muted/35 px-5 py-[clamp(1rem,3dvh,1.75rem)] sm:px-8 sm:py-7">
          {/* Settings is unreachable before sign-in, so the language switcher
              has to live on this screen for anyone who lands in the wrong one. */}
          <div class="absolute right-2 top-2 sm:right-3 sm:top-3">
            <LanguageMenu placement="bottom-end" context="login" />
          </div>
          <div class="mb-5 flex justify-center text-foreground">
            <Wordmark label="Ditto" />
          </div>
          <Loading
            fallback={
              <>
                <h1 class="text-center text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                  <T>Sign in to Ditto</T>
                </h1>
                <p class="mx-auto mt-1.5 max-w-xs text-center text-sm leading-5 text-muted-foreground sm:mt-2 sm:leading-6">
                  <T>Continue to Ditto.</T>
                </p>
              </>
            }
          >
            <h1 class="text-center text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {isCompletingChatGPT() ? (
                <T>Signing you in</T>
              ) : emailLinkHref() !== null ? (
                emailLinkNeedsEmail() ? (
                  <T>Confirm your email</T>
                ) : (
                  <T>Signing you in</T>
                )
              ) : emailLinkSentTo() ? (
                <T>Check your email</T>
              ) : microsoftLinkUser() ? (
                <T>Finish linking your account</T>
              ) : pendingLink() ? (
                <T>Sign in and link</T>
              ) : createdAccountEmail() ? (
                <T>Verify your email</T>
              ) : isPasswordReset() ? (
                <T>Reset password</T>
              ) : joinCompanyName() ? (
                <T>
                  Join <Var>{joinCompanyName()}</Var>
                </T>
              ) : accountLink() ? (
                <T>Link a Ditto account</T>
              ) : cliConnectLabel() ? (
                <T>
                  Connect <Var>{cliConnectLabel()}</Var>
                </T>
              ) : templateSignup() ? (
                <T>Set up your Docs to Notion agent</T>
              ) : crew && isCreatingAccount() ? (
                <T>
                  Your <Var>{crew.team}</Var> plan is ready
                </T>
              ) : isCreatingAccount() ? (
                <T>Create account</T>
              ) : (
                <T>Sign in to Ditto</T>
              )}
            </h1>
            <p class="mx-auto mt-1.5 max-w-xs text-center text-sm leading-5 text-muted-foreground sm:mt-2 sm:leading-6">
              {isCompletingChatGPT() ? (
                <T>Finishing sign-in with ChatGPT.</T>
              ) : emailLinkHref() !== null ? (
                emailLinkNeedsEmail() ? (
                  <T>Enter your email to finish signing in.</T>
                ) : (
                  <T>Finishing sign-in from your email link.</T>
                )
              ) : emailLinkSentTo() ? (
                <T>Open the link we sent to finish signing in.</T>
              ) : microsoftLinkUser() ? (
                <T>You're signed in. Finish linking your sign-in method.</T>
              ) : pendingLink() ? (
                <T>Choose the method you already use for this account.</T>
              ) : createdAccountEmail() ? (
                verificationMessage() ===
                VERIFICATION_MESSAGES.DELIVERY_FAILED ? (
                  t(VERIFICATION_MESSAGES.DELIVERY_FAILED)
                ) : (
                  <T>
                    Check your inbox and verify your email before signing in.
                  </T>
                )
              ) : isPasswordReset() ? (
                <T>Enter your email and we will send a reset link.</T>
              ) : joinCompanyName() ? (
                <T>
                  Create an account or sign in to join{" "}
                  <Var>{joinCompanyName()}</Var> on Ditto.
                </T>
              ) : accountLink() && isCreatingAccount() ? (
                <T>
                  Create the account you want to add to your Ditto MCP
                  connection, then approve the link.
                </T>
              ) : accountLink() ? (
                <T>
                  Sign in to the account you want to add to your Ditto MCP
                  connection, then approve the link.
                </T>
              ) : cliConnectLabel() && isCreatingAccount() ? (
                <T>
                  Create an account to connect <Var>{cliConnectLabel()}</Var> to
                  Ditto, then finish in your terminal.
                </T>
              ) : cliConnectLabel() ? (
                <T>
                  Sign in to connect <Var>{cliConnectLabel()}</Var> to Ditto,
                  then finish in your terminal.
                </T>
              ) : templateSignup() ? (
                <T>
                  Sign in or create an account, then review the agent and
                  connect the exact accounts it may use.
                </T>
              ) : reviewPlan ? (
                <T>
                  Continue to review{" "}
                  <Var>{reviewPlan === "plus" ? "Plus" : "Pro"}</Var>. You can
                  change plans before paying.
                </T>
              ) : crew && isCreatingAccount() ? (
                <T>
                  Sign up to review your team in Ditto chat. You decide when to
                  start.
                </T>
              ) : isCreatingAccount() ? (
                <T>Create your free account and give Ditto its first job.</T>
              ) : (
                <T>Continue to Ditto.</T>
              )}
            </p>
          </Loading>
          <Show
            when={
              !createdAccountEmail() &&
              !isPasswordReset() &&
              !pendingLink() &&
              !microsoftLinkUser() &&
              !emailLinkScreen()
            }
          >
            <p class="mx-auto mt-2 max-w-xs text-center text-xs leading-5 text-muted-foreground/80">
              <T>One agent that runs everything.</T>
            </p>
          </Show>
        </div>

        <div class="space-y-[clamp(0.75rem,2dvh,1.5rem)] px-5 py-[clamp(1rem,2.6dvh,2rem)] sm:px-8 sm:py-8">
          <Show
            when={!useSingleButtonDesktopAuth() || emailLinkScreen()}
            fallback={
              <div
                class="space-y-4 text-center"
                data-testid="desktop-single-sign-in"
              >
                <Show
                  when={desktopAuthLoading() && desktopAuthCode()}
                  fallback={
                    <Button
                      type="button"
                      class="h-11 w-full rounded-md font-semibold"
                      disabled={isAuthBusy()}
                      onClick={() => void handleDesktopDittoSignIn()}
                    >
                      <T>Sign in with Ditto</T>
                    </Button>
                  }
                >
                  <div class="space-y-2 rounded-md border border-border bg-muted/40 p-4">
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Confirm this code on auth.heyditto.ai in your browser:
                      </T>
                    </p>
                    <p
                      class="font-mono text-3xl font-semibold tracking-[0.3em]"
                      data-testid="desktop-login-pairing-code"
                    >
                      {desktopAuthCode()}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      class="w-full"
                      onClick={() => {
                        desktopAuthRunId += 1
                        desktopAuthAbort?.abort()
                        desktopAuthAbort = null
                        cancelDesktopDittoSignIn()
                        setDesktopAuthLoading(false)
                        setDesktopAuthCode(null)
                      }}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                </Show>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Sign in once in your default browser on auth.heyditto.ai to
                    connect Ditto Cloud.
                  </T>
                </p>
                <BittensorSignInButton
                  disabled={isAuthBusy()}
                  onSession={handleBittensorSession}
                />
                <Button
                  type="button"
                  variant="ghost"
                  class="w-full"
                  onClick={() => navigate("/")}
                >
                  <T>Continue locally without signing in</T>
                </Button>
              </div>
            }
          >
            <Show
              when={
                previewID &&
                !createdAccountEmail() &&
                !isPasswordReset() &&
                !emailLinkScreen()
              }
            >
              <aside
                class="rounded-md border border-border bg-muted/35 p-3 text-sm"
                aria-label={t(msg("Preview test account"))}
              >
                <p>
                  <T>
                    Test this preview with synthetic encrypted memories and
                    agents. Your production-encrypted memories cannot open here.
                  </T>
                </p>
                <button
                  type="button"
                  class="mt-2 underline"
                  onClick={() => {
                    setEmail(
                      `pr${previewID}-encrypted@preview-test.heyditto.ai`
                    )
                    if (isCreatingAccount()) switchMode("signin")
                    setEmailSignupMode(true)
                  }}
                >
                  <T>Use encrypted test account</T>
                </button>
                <p class="mt-1 text-xs text-muted-foreground">
                  <T>
                    Get the shared test password and account readiness from{" "}
                    <a
                      class="underline"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={`https://github.com/ditto-assistant/ditto-app/pull/${previewID}#discussion_bucket`}
                    >
                      this preview's PR comments
                    </a>
                    .
                  </T>
                </p>
              </aside>
            </Show>
            <Show
              when={
                !createdAccountEmail() &&
                !isPasswordReset() &&
                pendingLink() === null &&
                !microsoftLinkUser() &&
                !emailLinkScreen()
              }
            >
              <Show when={chatGPTLink()}>
                {(link) => (
                  <aside
                    class="space-y-3 rounded-md border border-border bg-muted/35 p-4 text-sm"
                    aria-label={t(msg("Connect ChatGPT"))}
                    data-testid="chatgpt-link-notice"
                  >
                    <p class="break-words">
                      <T>
                        <Var>
                          {link().maskedEmail || t(msg("Your ChatGPT email"))}
                        </Var>{" "}
                        already has a Ditto account.
                      </T>{" "}
                      {canAccessAuthenticatedRoutes(authUser()) ? (
                        <T>
                          Connect ChatGPT to the account you're signed in to?
                        </T>
                      ) : (
                        <T>
                          Sign in the way you usually do, and we'll connect
                          ChatGPT to it.
                        </T>
                      )}
                    </p>
                    <Show when={canAccessAuthenticatedRoutes(authUser())}>
                      <Button
                        type="button"
                        class="h-11 w-full font-semibold"
                        disabled={isAuthBusy()}
                        onClick={() => void connectChatGPT()}
                      >
                        <T>Connect ChatGPT</T>
                      </Button>
                    </Show>
                    <Button
                      type="button"
                      variant="ghost"
                      class="h-11 w-full"
                      disabled={isAuthBusy()}
                      onClick={dropChatGPTLink}
                    >
                      <T>Don't connect</T>
                    </Button>
                  </aside>
                )}
              </Show>
              <SignedInAccountsList
                disabled={isSubmitting() || socialProviderLoading() !== null}
                onSessionEnded={(account) => {
                  if (account.email) setEmail(account.email)
                }}
              />
              {/* Desktop instant start (DITTO-3077) leads; the usual card
                follows for anyone with an account. Nothing renders outside
                the desktop app or while the backend flag is off. */}
              <DesktopInstantStart
                disabled={isAuthBusy()}
                creatingAccount={isCreatingAccount()}
                onRunningChange={setInstantStartRunning}
                onSession={(session, signal) =>
                  handleBittensorSession(
                    session,
                    "bittensor_instant_start",
                    signal
                  )
                }
              />
            </Show>
            <Switch>
              <Match
                when={
                  isCompletingChatGPT() ||
                  (emailLinkHref() !== null && !emailLinkNeedsEmail())
                }
              >
                <p
                  role="status"
                  class="text-center text-sm text-muted-foreground"
                >
                  <T>Signing in...</T>
                </p>
              </Match>
              <Match when={emailLinkHref() !== null}>
                <EmailLinkConfirm
                  initialEmail={email()}
                  busy={isCompletingEmailLink()}
                  onConfirm={(address) => void finishEmailLink(address)}
                  onCancel={leaveEmailLink}
                />
              </Match>
              <Match when={emailLinkSentTo()}>
                <EmailLinkSent
                  email={emailLinkSentTo()}
                  busy={isAuthBusy()}
                  onResend={resendEmailLink}
                  showPasswordResetHint={passwordSignInEnabled}
                  inboxEvent={
                    emailLinkSentFor() === "signup"
                      ? "signup_open_inbox"
                      : "login_open_inbox"
                  }
                  onUseDifferentEmail={() => {
                    // The address typed for the old one stays behind
                    // otherwise, on a computer that may be shared.
                    clearPendingEmailLink()
                    setEmailLinkSentTo("")
                  }}
                />
              </Match>
              <Match when={microsoftLinkUser()}>
                <div class="space-y-4" role="status">
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Confirm the connection so you can use this method next
                      time.
                    </T>
                  </p>
                  <Button
                    type="button"
                    class="h-11 w-full font-semibold"
                    disabled={isLinkingMicrosoft() || isAuthBusy()}
                    onClick={() => void finishMicrosoftLink()}
                  >
                    {isLinkingMicrosoft() ? (
                      <T>Connecting...</T>
                    ) : (
                      <T>
                        Link <Var>{linkProviderLabel()}</Var>
                      </T>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    class="w-full"
                    disabled={isLinkingMicrosoft() || isAuthBusy()}
                    onClick={() => {
                      setMicrosoftLinkUser(null)
                      setPendingLink(null)
                      enterApp()
                    }}
                  >
                    <T>Continue without linking</T>
                  </Button>
                </div>
              </Match>
              <Match when={pendingLink()}>
                <div class="space-y-4">
                  <p class="break-all text-center text-sm font-medium text-foreground">
                    {pendingLink()?.email}
                  </p>
                  <p class="text-center text-sm text-muted-foreground">
                    <T>
                      Sign in to your existing account to add{" "}
                      <Var>{linkProviderLabel()}</Var>.
                    </T>
                  </p>
                  <Show when={linkAccountMismatch()}>
                    <p
                      role="alert"
                      class="text-center text-sm text-destructive"
                    >
                      <T>
                        That sign-in didn't match the verified account. Try
                        again with the email above.
                      </T>
                    </p>
                  </Show>
                  <Show when={!linkEmailMode() && linkMethods().length === 0}>
                    <p class="text-center text-xs leading-5 text-muted-foreground">
                      <T>
                        We can't tell which methods are linked. Choose one
                        you've used before.
                      </T>
                    </p>
                  </Show>
                  <Show
                    when={linkEmailMode()}
                    fallback={
                      <div class="flex flex-col gap-2 sm:gap-3">
                        <For each={linkChoices()}>
                          {(option) => (
                            <Button
                              type="button"
                              variant="outline"
                              class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
                              onClick={option.onClick}
                              aria-label={option.ariaLabel}
                              disabled={isAuthBusy()}
                            >
                              <Dynamic
                                component={option.icon}
                                class="h-4 w-4"
                              />
                              {socialProviderLoading() === option.loadingKey
                                ? t(msg("Opening {{label}}..."), {
                                    label: option.label,
                                  })
                                : t(msg("Continue with {{label}}"), {
                                    label: option.label,
                                  })}
                            </Button>
                          )}
                        </For>
                        <Show
                          when={
                            linkMethods().length === 0 ||
                            linkMethods().includes("password")
                          }
                        >
                          <Button
                            type="button"
                            variant="outline"
                            class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
                            onClick={() => {
                              if (!passwordSignInEnabled && emailLinkEnabled) {
                                const pendingEmail = pendingLink()?.email ?? ""
                                if (pendingEmail) {
                                  void sendEmailLink(pendingEmail, "signin")
                                }
                                return
                              }
                              setLinkEmailMode(true)
                            }}
                            disabled={isAuthBusy()}
                          >
                            <Mail class="h-4 w-4" />
                            <T>Continue with email</T>
                          </Button>
                        </Show>
                      </div>
                    }
                  >
                    <form onSubmit={handleSignIn} class="space-y-4">
                      <PasswordInput
                        id="link-password"
                        label={t(msg("Password"))}
                        placeholder={t(msg("Password"))}
                        value={password()}
                        onInput={(e) => setPassword(e.currentTarget.value)}
                        showPassword={showPassword()}
                        togglePasswordVisibility={togglePasswordVisibility}
                        autoComplete="current-password"
                        disabled={isAuthBusy()}
                        required
                      />
                      <Button
                        type="submit"
                        class="h-11 w-full font-semibold"
                        disabled={isAuthBusy()}
                      >
                        <T>Sign in and link</T>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        class="w-full"
                        disabled={isAuthBusy()}
                        onClick={() => setLinkEmailMode(false)}
                      >
                        <T>Other sign-in methods</T>
                      </Button>
                    </form>
                  </Show>
                  <Button
                    type="button"
                    variant="ghost"
                    class="w-full"
                    disabled={isAuthBusy()}
                    onClick={() => {
                      if (readPendingEmailLink()?.linkMethod) {
                        clearPendingEmailLink()
                      }
                      setPendingLink(null)
                      setPendingCred(null)
                      setLinkEmailMode(false)
                      setLinkAccountMismatch(false)
                    }}
                  >
                    {linkAccountMismatch() ? (
                      <T>Continue without linking</T>
                    ) : (
                      <T>Back to sign in</T>
                    )}
                  </Button>
                </div>
              </Match>
              {/* Email signup success */}
              <Match when={createdAccountEmail()}>
                <div class="space-y-4 text-center sm:space-y-5">
                  <div class="mx-auto flex size-12 items-center justify-center rounded-lg border bg-muted/50 text-primary sm:size-14">
                    <MailCheck class="size-6 sm:size-7" aria-hidden="true" />
                  </div>
                  <div class="space-y-2">
                    <h2 class="text-lg font-semibold text-foreground">
                      <T>Account created</T>
                    </h2>
                    <p class="text-sm leading-6 text-muted-foreground">
                      <Show
                        when={
                          verificationMessage() ===
                          VERIFICATION_MESSAGES.DELIVERY_FAILED
                        }
                        fallback={
                          <>
                            <T>Check</T>{" "}
                            <span class="font-medium text-foreground">
                              {createdAccountEmail()}
                            </span>{" "}
                            <T>
                              for a verification link. It can take a minute to
                              arrive. Verify your email before signing in to
                              Ditto.
                            </T>
                          </>
                        }
                      >
                        {t(VERIFICATION_MESSAGES.DELIVERY_FAILED)}
                      </Show>
                    </p>
                  </div>
                  <nav
                    aria-label={t(msg("Open your inbox"))}
                    class="flex flex-wrap justify-center gap-2"
                  >
                    <For each={emailInboxLinks(createdAccountEmail() ?? "")}>
                      {(inbox) => (
                        <a
                          href={inbox.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t(msg("Open {{provider}}"), {
                            provider: inbox.name,
                          })}
                          class={cn(
                            buttonVariants({ variant: "outline" }),
                            "h-11 gap-1.5 rounded-full px-4 text-sm font-semibold"
                          )}
                          onClick={() =>
                            track("signup_open_inbox", { provider: inbox.id })
                          }
                        >
                          {inbox.name}
                          <ExternalLink class="size-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </For>
                  </nav>
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 w-full rounded-lg text-base font-semibold sm:h-12"
                    onClick={handleResendVerification}
                    disabled={verificationResendDisabled()}
                  >
                    {verificationResendButtonLabel(t(msg("Resend email")))}
                  </Button>
                  <Button
                    type="button"
                    class="h-11 w-full rounded-lg text-base font-semibold sm:h-12"
                    onClick={() => void handleBackToLoginAfterSignup()}
                  >
                    <T>Back to login</T>
                  </Button>
                </div>
              </Match>

              {/* Password reset success */}
              <Match when={isPasswordReset() && resetEmailSent()}>
                <div class="space-y-4 text-center">
                  <div class="mx-auto flex size-14 items-center justify-center rounded-full border border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]">
                    <CheckCircle class="size-7" />
                  </div>
                  <h3 class="text-lg font-semibold text-foreground">
                    <T>Email sent</T>
                  </h3>
                  <p class="text-sm text-muted-foreground">
                    {/* One key, one sentence: the inline element becomes a
                      movable {0} slot so verb-final locales can reposition
                      the address. */}
                    <T>
                      We&apos;ve sent a password reset link to{" "}
                      <strong>{email()}</strong>. Check your inbox and follow
                      the instructions to reset your password.
                    </T>
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setIsPasswordReset(false)
                      setResetEmailSent(false)
                      setEmail("")
                    }}
                    class="w-full"
                  >
                    <T>Back to sign in</T>
                  </Button>
                </div>
              </Match>

              {/* Password reset form */}
              <Match when={isPasswordReset()}>
                <form
                  onSubmit={handlePasswordReset}
                  class="space-y-4 sm:space-y-5"
                >
                  <div class="space-y-2">
                    <label
                      for="login-reset-email"
                      class="block text-sm font-medium text-foreground"
                    >
                      <T>Email</T>
                    </label>
                    <Input
                      id="login-reset-email"
                      type="email"
                      placeholder="you@example.com"
                      value={email()}
                      onInput={(e) => setEmail(e.currentTarget.value)}
                      autocomplete="email"
                      disabled={isAuthBusy()}
                      class="h-11 rounded-md bg-input px-3 shadow-none"
                      required
                    />
                  </div>
                  <div class="pt-2">
                    <Button
                      type="submit"
                      disabled={isAuthBusy()}
                      class="h-11 w-full rounded-md font-semibold"
                    >
                      {isSubmitting() ? (
                        <T>Sending reset link...</T>
                      ) : (
                        <T>Send reset link</T>
                      )}
                    </Button>
                  </div>
                </form>
                <Button
                  variant="ghost"
                  onClick={() => setIsPasswordReset(false)}
                  disabled={isAuthBusy()}
                  class="w-full"
                >
                  <T>Back to sign in</T>
                </Button>
              </Match>

              {/* Sign in/Sign up form (default) */}
              <Match when={true}>
                {/* Create-account leads with the one-tap providers; Email is
                  just another option. Picking it slides this list up and out
                  and reveals the form below — the back button reverses it.
                  Both collapsibles share one wrapper so the collapsed one
                  doesn't claim its own space-y gap. */}
                <div>
                  <Show when={!isCreatingAccount() || !hasSocialProviders}>
                    <BittensorSignInButton
                      disabled={isAuthBusy()}
                      onSession={handleBittensorSession}
                    />
                  </Show>
                  <Show when={isCreatingAccount() && hasSocialProviders}>
                    <Collapsible open={!emailSignupMode()}>
                      <div class="flex flex-col gap-2 sm:gap-3">
                        <BittensorSignInButton
                          disabled={isAuthBusy()}
                          onSession={handleBittensorSession}
                        />
                        <SocialProviderList />
                        <Button
                          variant="outline"
                          class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
                          onClick={enterEmailSignup}
                          aria-label={t(msg("Sign up with email"))}
                          disabled={isAuthBusy()}
                        >
                          <Mail class="h-4 w-4" />
                          <T>Email</T>
                        </Button>
                      </div>
                    </Collapsible>
                  </Show>

                  <Collapsible
                    open={
                      !isCreatingAccount() ||
                      !hasSocialProviders ||
                      emailSignupMode()
                    }
                  >
                    <Show when={isCreatingAccount() && hasSocialProviders}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="-ml-2 mb-3 text-muted-foreground"
                        onClick={exitEmailSignup}
                      >
                        <ArrowLeft class="h-4 w-4" />
                        <T>All sign-up options</T>
                      </Button>
                    </Show>
                    <form
                      onSubmit={
                        !isCreatingAccount()
                          ? passwordSignInEnabled
                            ? handleSignIn
                            : handleEmailLinkSignIn
                          : usePasswordSignup()
                            ? handleSignUpClick
                            : handleEmailLinkSignUp
                      }
                    >
                      <div class="space-y-[clamp(0.75rem,2dvh,1.25rem)]">
                        <div class="space-y-2">
                          <label
                            for="login-email"
                            class="block text-sm font-medium text-foreground"
                          >
                            <T>Email</T>
                          </label>
                          <Input
                            id="login-email"
                            type="email"
                            placeholder="you@example.com"
                            value={email()}
                            onInput={(e) => setEmail(e.currentTarget.value)}
                            autocomplete="email"
                            disabled={isAuthBusy()}
                            class="h-11 rounded-md bg-input px-3 shadow-none"
                            required
                          />
                        </div>

                        <Show
                          when={
                            (!isCreatingAccount() && passwordSignInEnabled) ||
                            (isCreatingAccount() && usePasswordSignup())
                          }
                        >
                          <PasswordInput
                            id="login-password"
                            label={t(msg("Password"))}
                            placeholder={t(msg("Password"))}
                            value={password()}
                            onInput={(e) => setPassword(e.currentTarget.value)}
                            showPassword={showPassword()}
                            togglePasswordVisibility={togglePasswordVisibility}
                            autoComplete={
                              isCreatingAccount()
                                ? "new-password"
                                : "current-password"
                            }
                            disabled={isAuthBusy()}
                            required
                          />
                        </Show>

                        <Show when={isCreatingAccount() && usePasswordSignup()}>
                          <PasswordInput
                            id="login-retype-password"
                            label={t(msg("Confirm password"))}
                            placeholder={t(msg("Confirm password"))}
                            value={retypePassword()}
                            onInput={(e) =>
                              setRetypePassword(e.currentTarget.value)
                            }
                            showPassword={showRetypePassword()}
                            togglePasswordVisibility={() =>
                              setShowRetypePassword(!showRetypePassword())
                            }
                            autoComplete="new-password"
                            disabled={isAuthBusy()}
                            required
                          />
                        </Show>

                        <div class="pt-1 sm:pt-2">
                          <Button
                            type="submit"
                            disabled={isAuthBusy()}
                            class="h-11 w-full rounded-md font-semibold"
                          >
                            {isSubmitting() ? (
                              !isCreatingAccount() && passwordSignInEnabled ? (
                                <T>Signing in...</T>
                              ) : isCreatingAccount() && usePasswordSignup() ? (
                                <T>Creating account...</T>
                              ) : (
                                <T>Sending link...</T>
                              )
                            ) : !isCreatingAccount() ? (
                              passwordSignInEnabled ? (
                                <T>Sign in</T>
                              ) : (
                                <>
                                  <Mail class="h-4 w-4" />
                                  <T>Email me a sign-in link</T>
                                </>
                              )
                            ) : usePasswordSignup() ? (
                              <T>Create account</T>
                            ) : (
                              <T>Continue with email</T>
                            )}
                          </Button>
                          <Show
                            when={
                              emailLinkEnabled &&
                              !isCreatingAccount() &&
                              passwordSignInEnabled
                            }
                          >
                            <Button
                              type="button"
                              variant="outline"
                              class="mt-2 h-11 w-full rounded-md font-medium shadow-none"
                              disabled={isAuthBusy()}
                              onClick={() =>
                                void sendEmailLink(email(), "signin")
                              }
                            >
                              <Mail class="h-4 w-4" />
                              <T>Email me a sign-in link</T>
                            </Button>
                          </Show>
                        </div>
                      </div>
                    </form>

                    <Show when={!isCreatingAccount() && passwordSignInEnabled}>
                      <div class="pt-[clamp(0.75rem,2dvh,1.5rem)] text-center">
                        <button
                          type="button"
                          onClick={() => setIsPasswordReset(true)}
                          class="text-sm font-medium text-link transition-colors hover:text-link/90"
                        >
                          <T>Forgot your password?</T>
                        </button>
                      </div>
                    </Show>
                  </Collapsible>
                </div>
              </Match>
            </Switch>

            {/* Sign-in keeps the classic layout: form first, providers below a
              divider. Create-account renders its providers in the picker
              above instead. */}
            <Show
              when={
                hasSocialProviders &&
                !createdAccountEmail() &&
                !microsoftLinkUser() &&
                !pendingLink() &&
                !isCreatingAccount() &&
                !isPasswordReset() &&
                !emailLinkScreen()
              }
            >
              <div class="relative py-1 sm:py-2">
                <div class="absolute inset-0 flex items-center">
                  <div class="w-full border-t border-border/50"></div>
                </div>
                <div class="relative flex justify-center text-xs uppercase">
                  <span class="bg-card px-3 text-muted-foreground">
                    <T>or continue with</T>
                  </span>
                </div>
              </div>
              <div class="flex flex-col gap-2 sm:gap-3">
                <SocialProviderList />
              </div>
            </Show>

            <Show
              when={
                !createdAccountEmail() &&
                !isPasswordReset() &&
                !pendingLink() &&
                !microsoftLinkUser() &&
                !emailLinkScreen()
              }
            >
              {/* The other flow gets a real button, not a buried text link — new
                visitors kept missing "Create one here" at the bottom of the
                sign-in card. */}
              <div class="space-y-2 pt-1">
                <p class="text-center text-sm text-muted-foreground">
                  {isCreatingAccount() ? (
                    <T>Already have an account?</T>
                  ) : (
                    <T>Don't have an account?</T>
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  class="h-11 w-full rounded-md font-semibold"
                  onClick={() =>
                    switchMode(isCreatingAccount() ? "signin" : "signup")
                  }
                >
                  {isCreatingAccount() ? (
                    <T>Sign in instead</T>
                  ) : (
                    <T>Create an account</T>
                  )}
                </Button>
              </div>
            </Show>

            <Show
              when={
                !createdAccountEmail() &&
                !emailLinkScreen() &&
                verificationMessage()
              }
            >
              <div class="rounded-md border border-primary/25 bg-primary/10 p-4 text-sm text-foreground">
                <div class="mb-3 flex items-start gap-3">
                  <AlertCircle class="h-5 w-5 flex-shrink-0" />
                  <span>{t(verificationMessage())}</span>
                </div>
                <Show
                  when={
                    verificationMessage() ===
                    VERIFICATION_MESSAGES.EMAIL_NOT_VERIFIED
                  }
                >
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleResendVerification}
                    disabled={verificationResendDisabled()}
                    class="w-full bg-card"
                  >
                    {verificationResendButtonLabel(
                      t(msg("Resend verification email"))
                    )}
                  </Button>
                </Show>
              </div>
            </Show>

            <Show when={isCreatingAccount() && !isPasswordReset()}>
              <p class="pt-2 text-center text-xs text-muted-foreground">
                <T>By signing up, you agree to our</T>{" "}
                <button
                  class="font-medium text-link transition-colors hover:text-link/90"
                  onClick={() => {
                    setShowTOS(true)
                    setIsViewingTOS(true)
                  }}
                >
                  <T>Terms of Service</T>
                </button>
              </p>
            </Show>
          </Show>
        </div>
      </div>

      <TermsOfServiceDialog
        open={showTOS}
        onOpenChange={(open) => {
          setShowTOS(open)
          if (!open) {
            setIsViewingTOS(false)
          }
        }}
        isNewAccount={!isViewingTOS() && isCreatingAccount()}
        onAccept={handleSignUp}
      />
    </div>
  )
}

/**
 * Ditto is not served in Tier 1 sanctioned regions, and Google refuses sign-in
 * there too, with an error that never says why (backend#1702). Ask the backend
 * before anyone signs in, and again when a provider sign-in fails, and show
 * the region page instead of the form (and instead of the opaque error).
 */
const Login = () => {
  const [regionBlocked, setRegionBlocked] = createSignal(false)
  let tracked = false
  // A served region is remembered, so a later sign-in failure shows its error
  // at once; a check in flight is shared. A failed or timed-out check is not
  // remembered, so the next failure asks again.
  let knownServed = false
  let inFlight: Promise<boolean> | null = null
  const checkRegionBlocked = (source: string): Promise<boolean> => {
    if (regionBlocked()) return Promise.resolve(true)
    if (knownServed) return Promise.resolve(false)
    if (inFlight) return inFlight
    inFlight = (async () => {
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      const status = await Promise.race([
        fetchRegionAnswer().catch(() => null),
        new Promise<null>((done) => {
          timeoutId = setTimeout(() => done(null), 4000)
        }),
      ])
      clearTimeout(timeoutId)
      if (!status) return false
      if (!status.blocked) {
        knownServed = true
        return false
      }
      setRegionBlocked(true)
      if (!tracked) {
        tracked = true
        track("Region Blocked", { country: status.countryCode, source })
      }
      return true
    })().finally(() => {
      inFlight = null
    })
    return inFlight
  }
  // Ask once the component is set up. Not from onSettled: on the real
  // signed-out page that hook never ran (no request reached the backend),
  // although it did under jsdom. A microtask runs outside this owned scope,
  // so the reads and the later write happen where they are allowed.
  queueMicrotask(() => {
    void checkRegionBlocked("login")
  })

  return (
    <Show when={!regionBlocked()} fallback={<RegionBlocked />}>
      <LoginForm checkRegionBlocked={checkRegionBlocked} />
    </Show>
  )
}

export default Login
