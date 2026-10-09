import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import { useNavigate, useSearchParams } from "@solidjs/router"
import { FirebaseError } from "firebase/app"
import {
  type AuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  type OAuthCredential,
  OAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  TwitterAuthProvider,
  type User,
} from "firebase/auth"
import { AlertCircle, Eye, EyeOff } from "lucide-solid"
import {
  createEffect,
  createSignal,
  For,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { toast } from "sonner-solid"
import { createUser } from "@/api/createUser"
import { getUser } from "@/api/getUser"
import {
  AuthPanelHeader,
  AuthScreenShell,
} from "@/components/auth/AuthScreenShell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import { useAuth } from "@/hooks/useAuth"
import { track } from "@/lib/analytics"
import { appendAuthAPIBaseOverride } from "@/lib/authGateLoginPath"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { SiApple, SiGithub, SiGoogle, SiTwitter } from "@/lib/brand-icons"
import { copyTextToClipboard } from "@/lib/clipboard"
import { auth } from "@/lib/firebase"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

const VERIFICATION_MESSAGES = {
  EMAIL_NOT_VERIFIED: "Please verify your email before signing in.",
  VERIFICATION_SENT:
    "A verification email has been sent to your email address. Please verify your email and then sign in.",
  VERIFICATION_RESENT:
    "A new verification email has been sent. Please check your inbox and verify your email before signing in.",
} as const

type AuthErrorDetails = {
  code?: string
  message: string
  copyText: string
}

const authInputClass =
  "h-12 rounded-lg border-border/55 bg-[color:var(--glass-control)] px-4 text-foreground shadow-[inset_0_1px_0_var(--glass-highlight)] backdrop-blur-md transition-colors placeholder:text-muted-foreground/75 focus:border-primary/70 focus:ring-2 focus:ring-primary/20"

const authPrimaryButtonClass =
  "h-12 w-full rounded-lg text-base font-semibold shadow-lg shadow-primary/10 transition-all duration-200 hover:bg-primary/90 hover:shadow-primary/20"

const authSecondaryButtonClass =
  "glass-card h-12 w-full rounded-lg border-border/55 bg-[color:var(--glass-control)] text-base font-medium shadow-sm transition-all duration-200 hover:bg-muted/55 hover:text-foreground hover:shadow-md"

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

type PasswordInputProps = {
  value: string
  onChange: (e: Event & { currentTarget: HTMLInputElement }) => void
  placeholder: string
  showPassword: boolean
  togglePasswordVisibility: () => void
  required?: boolean
}

const PasswordInput = (props: PasswordInputProps) => (
  <div class="relative w-full">
    <Input
      type={props.showPassword ? "text" : "password"}
      placeholder={props.placeholder}
      value={props.value}
      onChange={props.onChange}
      class={cn(authInputClass, "pr-10")}
      required={props.required}
    />
    <button
      type="button"
      onClick={props.togglePasswordVisibility}
      class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground focus:outline-none"
      aria-label={props.showPassword ? "Hide password" : "Show password"}
    >
      <Show when={props.showPassword} fallback={<Eye class="h-5 w-5" />}>
        <EyeOff class="h-5 w-5" />
      </Show>
    </button>
  </div>
)

const Login = () => {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [email, setEmail] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [retypePassword, setRetypePassword] = createSignal("")
  const [firstName, setFirstName] = createSignal("")
  const [lastName, setLastName] = createSignal("")
  const [isCreatingAccount, setIsCreatingAccount] = createSignal(false)
  const [isNewSocialUser, setIsNewSocialUser] = createSignal(false)
  const [showPassword, setShowPassword] = createSignal(false)
  const [verificationMessage, setVerificationMessage] = createSignal("")
  const [showTOS, setShowTOS] = createSignal(false)
  const [isViewingTOS, setIsViewingTOS] = createSignal(false)
  const [isPasswordReset, setIsPasswordReset] = createSignal(false)
  const [resetEmailSent, setResetEmailSent] = createSignal(false)
  const [resendingVerification, setResendingVerification] = createSignal(false)
  const [pendingCred, setPendingCred] = createSignal<OAuthCredential | null>(
    null
  )
  const [authReasonShown, setAuthReasonShown] = createSignal(false)
  const [isResolvingRedirect, setIsResolvingRedirect] = createSignal(
    !Capacitor.isNativePlatform()
  )
  const [searchParams] = useSearchParams<{
    redirect?: string
    next?: string
    authReason?: string
  }>()
  // SolidJS router: searchParams is a reactive object, access properties directly
  // `next` is accepted as an alias for `redirect` so externally-documented URLs
  // like /login?next=/mcp/newkey work without changes here.
  const redirectTo = (): string =>
    appendAuthAPIBaseOverride(searchParams.redirect ?? searchParams.next ?? "/")

  // SolidJS: createEffect auto-tracks, no deps array. Signals must be called.
  createEffect(() => {
    if (isResolvingRedirect() || isNewSocialUser()) return
    const currentUser = user()
    if (canAccessAuthenticatedRoutes(currentUser)) {
      navigate(redirectTo())
    }
  })

  createEffect(() => {
    if (authReasonShown()) return
    if (searchParams.authReason !== "email-verification-required") return
    setAuthReasonShown(true)
    setVerificationMessage(VERIFICATION_MESSAGES.EMAIL_NOT_VERIFIED)
  })

  const handleSignIn = async (e?: Event) => {
    if (e) e.preventDefault()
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

      track("login", { method: "email" })
      // The navigation will be handled by the createEffect hook
    } catch (error) {
      console.error("Error signing in:", error)
      toast.error("Invalid email or password. Please try again.")
    }
  }

  const handleSignUp = async () => {
    // This is called after TOS acceptance, so just finish the signup process
    try {
      setVerificationMessage(VERIFICATION_MESSAGES.VERIFICATION_SENT)

      // Switch back to sign-in mode and clear fields after successful signup
      setIsCreatingAccount(false)
      setEmail("")
      setPassword("")
      setRetypePassword("")
      setFirstName("")
      setLastName("")
    } catch (error) {
      console.error("Error completing signup:", error)
      toast.error("Error completing signup. Please try again.")
    }
  }

  // Shared post-signin logic for all social providers
  const handlePostSocialSignIn = async (user: User, method: string) => {
    // Link any pending credential from a previous account-exists error
    const cred = pendingCred()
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

    const userResult = await getUser()
    const isNewUser = userResult.err || !userResult.ok

    if (isNewUser) {
      localStorage.removeItem("hasSeenTOS")
    }

    const email = user.email
    if (isNewUser && email) {
      const createUserResult = await createUser({
        userID: user.uid,
        email: email,
        firstName: user.displayName?.split(" ")[0] || "",
        lastName: user.displayName?.split(" ")[1] || "",
      })
      if (createUserResult.err) {
        console.error("Error saving user to backend:", createUserResult.err)
      }
    }

    if (isNewUser) {
      track("signup_completed", { method })
      setIsNewSocialUser(true)
      setShowTOS(true)
      return
    }

    track("login", { method })
    navigate(redirectTo())
  }

  const copyAuthDebugText = async (text: string, label: string) => {
    try {
      await copyToClipboard(text)
      toast.success(`${label} copied to clipboard.`)
    } catch (copyError) {
      console.error("Failed to copy auth debug text:", copyError)
      toast.error(`Couldn't copy ${label.toLowerCase()}. Please try again.`)
    }
  }

  const getAuthErrorDetails = (
    error: unknown,
    method: string,
    fallbackMessage = `Error signing in with ${method}. Please try again.`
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
        label: "Copy details",
        onClick: () => {
          void copyAuthDebugText(details.copyText, "Error details")
        },
      },
    })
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
      if (credential) {
        setPendingCred(credential)
        const conflictEmail =
          (error.customData?.email as string | undefined) ?? ""
        const title = conflictEmail
          ? `An account with ${conflictEmail} already exists.`
          : "An account with this email already exists."

        showAuthErrorToast(title, {
          code: error.code,
          message:
            "Please sign in with your original method to link your accounts.",
          copyText: `provider=${method}\ncode=${error.code}\nmessage=${error.message}`,
        })
        return
      }
    }

    console.error(`Error signing in with ${method}:`, error)
    const details = getAuthErrorDetails(error, method)
    track("login_failed", { method, error_code: details.code ?? "unknown" })
    showAuthErrorToast(`Error signing in with ${method}.`, details)
  }

  const handleSocialSignIn = async (provider: AuthProvider, method: string) => {
    try {
      const result = await signInWithPopup(auth, provider)
      await handlePostSocialSignIn(result.user, method)
    } catch (error) {
      handleSocialSignInError(error, method)
    }
  }

  onMount(() => {
    if (Capacitor.isNativePlatform()) {
      setIsResolvingRedirect(false)
      return
    }

    void getRedirectResult(auth)
      .then(async (result) => {
        if (result) await handlePostSocialSignIn(result.user, "google")
      })
      .catch((error) => handleSocialSignInError(error, "google"))
      .finally(() => setIsResolvingRedirect(false))
  })

  const handleGoogleSignIn = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        const result = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true,
          useCredentialManager: isNativeAndroid() ? false : undefined,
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
      }
    } else {
      const platformInfo = getPlatformInfo()
      if (!platformInfo.isMobile || !platformInfo.isPWA) {
        await handleSocialSignIn(new GoogleAuthProvider(), "google")
        return
      }

      try {
        // Mobile standalone browsers often block the popup Firebase Auth uses
        // on desktop. A full-page redirect keeps Google sign-in in the same
        // browsing context, then onMount completes the returned credential.
        await signInWithRedirect(auth, new GoogleAuthProvider())
      } catch (error) {
        handleSocialSignInError(error, "google")
      }
    }
  }

  const handleGithubSignIn = async () => {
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
      }
    } else {
      await handleSocialSignIn(new GithubAuthProvider(), "github")
    }
  }

  const handleTwitterSignIn = async () => {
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
      }
    } else {
      await handleSocialSignIn(new TwitterAuthProvider(), "twitter")
    }
  }

  const handleAppleSignIn = async () => {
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
      }
    } else {
      // Web: Firebase handles the popup + nonce for us.
      const provider = new OAuthProvider("apple.com")
      provider.addScope("email")
      provider.addScope("name")
      await handleSocialSignIn(provider, "apple")
    }
  }

  // Sign-in provider order by platform:
  // - Mac OS / iOS: Apple first (native platform ecosystem)
  // - Android / default: Google first
  // - X and GitHub always come after the primary pair, with X above GitHub
  // Platform info is cached for the session, so compute once at render time.
  const { isIOS, isMac } = getPlatformInfo()
  // The "or continue with" divider above already provides that context,
  // so the visible label is just the provider name. `ariaLabel` keeps the
  // full intent available to screen readers that jump straight to the button.
  const appleOption = {
    icon: SiApple,
    label: "Apple",
    ariaLabel: "Continue with Apple",
    onClick: handleAppleSignIn,
  }
  const googleOption = {
    icon: SiGoogle,
    label: "Google",
    ariaLabel: "Continue with Google",
    onClick: handleGoogleSignIn,
  }
  const twitterOption = {
    icon: SiTwitter,
    label: "Twitter",
    ariaLabel: "Continue with X (Twitter)",
    onClick: handleTwitterSignIn,
  }
  const githubOption = {
    icon: SiGithub,
    label: "GitHub",
    ariaLabel: "Continue with GitHub",
    onClick: handleGithubSignIn,
  }
  const signInOptions =
    isIOS || isMac
      ? [appleOption, googleOption, twitterOption, githubOption]
      : [googleOption, appleOption, twitterOption, githubOption]

  const handleResendVerification = async () => {
    if (!auth.currentUser) {
      toast.error("No user found. Please sign in again.")
      return
    }

    setResendingVerification(true)
    try {
      const actionCodeSettings = {
        url: appendAuthAPIBaseOverride(`${window.location.origin}/login`),
        handleCodeInApp: false,
      }
      await sendEmailVerification(auth.currentUser, actionCodeSettings)
      toast.success("Verification email sent! Please check your inbox.")
      setVerificationMessage(VERIFICATION_MESSAGES.VERIFICATION_RESENT)
    } catch (error) {
      console.error("Error resending verification email:", error)

      if (!(error instanceof FirebaseError)) {
        toast.error("Error sending verification email. Please try again.")
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/too-many-requests":
          "Too many requests. Please wait before trying again.",
        "auth/user-token-expired": "Session expired. Please sign in again.",
      }

      toast.error(
        errorMessages[error.code] ||
          "Error sending verification email. Please try again."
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
    if (!email()) {
      toast.error("Please enter your email address.")
      return
    }

    try {
      const actionCodeSettings = {
        url: appendAuthAPIBaseOverride(`${window.location.origin}/login`),
        handleCodeInApp: false,
      }
      await sendPasswordResetEmail(auth, email(), actionCodeSettings)
      setResetEmailSent(true)
      toast.success("Password reset email sent! Check your inbox.")
    } catch (error) {
      console.error("Error sending password reset email:", error)

      if (!(error instanceof FirebaseError)) {
        toast.error("Error sending password reset email. Please try again.")
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/user-not-found": "No account found with this email address.",
        "auth/invalid-email": "Please enter a valid email address.",
        "auth/too-many-requests": "Too many attempts. Please try again later.",
      }

      toast.error(
        errorMessages[error.code] ||
          "Error sending password reset email. Please try again."
      )
    }
  }

  const handleSignUpClick = async (e?: Event) => {
    if (e) e.preventDefault()
    // Validate form fields before creating account
    if (
      !email() ||
      !password() ||
      !retypePassword() ||
      !firstName() ||
      !lastName()
    ) {
      toast.error("Please fill out all fields before signing up.")
      return
    }

    if (password() !== retypePassword()) {
      toast.error("Passwords do not match. Please try again.")
      return
    }

    try {
      // Create the user account first
      const userCredential = await createUserWithEmailAndPassword(
        auth,
        email(),
        password()
      )
      const user = userCredential.user

      // Send email verification with continue URL back to login
      const actionCodeSettings = {
        url: appendAuthAPIBaseOverride(`${window.location.origin}/login`),
        handleCodeInApp: false,
      }
      await sendEmailVerification(user, actionCodeSettings)

      // Call the function to save user data to backend
      const createUserResult = await createUser({
        userID: user.uid,
        email: email(),
        firstName: firstName(),
        lastName: lastName(),
      })
      if (createUserResult.err) {
        console.error("Error saving user to backend:", createUserResult.err)
        // Continue with the flow even if backend save fails
      }

      // Track successful email signup
      track("signup_completed", { method: "email" })

      // Now show TOS - user.uid will be available since account is created
      setShowTOS(true)
      setIsViewingTOS(false)
    } catch (error) {
      console.error("Error creating account:", error)
      track("signup_failed", { method: "email" })

      // Handle specific Firebase auth errors
      if (!(error instanceof FirebaseError)) {
        toast.error("Error creating account. Please try again.")
        return
      }

      const errorMessages: Record<string, string> = {
        "auth/weak-password": "Password should be at least 6 characters.",
        "auth/email-already-in-use":
          "An account with this email already exists.",
        "auth/invalid-email": "Please enter a valid email address.",
      }

      toast.error(
        errorMessages[error.code] || "Error creating account. Please try again."
      )
    }
  }

  return (
    <AuthScreenShell>
      <>
        <AuthPanelHeader
          title={
            isPasswordReset()
              ? "Reset password"
              : isCreatingAccount()
                ? "Create account"
                : "Sign in to Ditto"
          }
          description={
            isPasswordReset()
              ? "Enter the email connected to your Ditto account."
              : isCreatingAccount()
                ? "Create your account and start carrying context forward."
                : "Continue to your memories."
          }
        />

        <div class="space-y-6 px-6 py-8 sm:px-8">
          <Switch>
            {/* Password reset success */}
            <Match when={isPasswordReset() && resetEmailSent()}>
              <div class="text-center space-y-4">
                <div class="flex items-center justify-center w-16 h-16 mx-auto rounded-full bg-green-100 dark:bg-green-900/20">
                  <svg
                    class="w-8 h-8 text-green-600 dark:text-green-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width={2}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <h3 class="text-lg font-semibold text-foreground">
                  Email Sent!
                </h3>
                <p class="text-sm text-muted-foreground">
                  We&apos;ve sent a password reset link to{" "}
                  <strong>{email()}</strong>. Check your inbox and follow the
                  instructions to reset your password.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsPasswordReset(false)
                    setResetEmailSent(false)
                    setEmail("")
                  }}
                  class={authSecondaryButtonClass}
                >
                  Back to Sign In
                </Button>
              </div>
            </Match>

            {/* Password reset form */}
            <Match when={isPasswordReset()}>
              <p class="text-sm text-muted-foreground text-center">
                Enter your email address and we&apos;ll send you a link to reset
                your password.
              </p>
              <form onSubmit={handlePasswordReset}>
                <Input
                  type="email"
                  placeholder="Email"
                  value={email()}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                  class={authInputClass}
                  required
                />
                <div class="pt-2">
                  <Button type="submit" class={authPrimaryButtonClass}>
                    Send Reset Email
                  </Button>
                </div>
              </form>
              <Button
                variant="ghost"
                onClick={() => setIsPasswordReset(false)}
                class="w-full text-muted-foreground hover:text-foreground"
              >
                Back to Sign In
              </Button>
            </Match>

            {/* Sign in/Sign up form (default) */}
            <Match when={true}>
              <form
                onSubmit={
                  isCreatingAccount() ? handleSignUpClick : handleSignIn
                }
              >
                <Show when={isCreatingAccount()}>
                  <div class="grid grid-cols-2 gap-4 mb-6">
                    <Input
                      type="text"
                      placeholder="First Name"
                      value={firstName()}
                      onChange={(e) => setFirstName(e.currentTarget.value)}
                      class={authInputClass}
                      required
                    />
                    <Input
                      type="text"
                      placeholder="Last Name"
                      value={lastName()}
                      onChange={(e) => setLastName(e.currentTarget.value)}
                      class={authInputClass}
                      required
                    />
                  </div>
                </Show>

                <div class="space-y-6">
                  <Input
                    type="email"
                    placeholder="Email"
                    value={email()}
                    onChange={(e) => setEmail(e.currentTarget.value)}
                    class={authInputClass}
                    required
                  />

                  <PasswordInput
                    placeholder="Password"
                    value={password()}
                    onChange={(e) => setPassword(e.currentTarget.value)}
                    showPassword={showPassword()}
                    togglePasswordVisibility={togglePasswordVisibility}
                    required
                  />

                  <Show when={isCreatingAccount()}>
                    <PasswordInput
                      placeholder="Re-type Password"
                      value={retypePassword()}
                      onChange={(e) => setRetypePassword(e.currentTarget.value)}
                      showPassword={showPassword()}
                      togglePasswordVisibility={togglePasswordVisibility}
                      required
                    />
                  </Show>

                  <div class="pt-2">
                    <Button type="submit" class={authPrimaryButtonClass}>
                      {isCreatingAccount() ? "Sign Up" : "Sign In"}
                    </Button>
                  </div>
                </div>
              </form>

              <Show when={!isCreatingAccount()}>
                <div class="text-center">
                  <button
                    type="button"
                    onClick={() => setIsPasswordReset(true)}
                    class="text-sm font-medium text-link transition-colors hover:text-link/90"
                  >
                    Forgot your password?
                  </button>
                </div>
              </Show>
            </Match>
          </Switch>

          <Show when={!isCreatingAccount() && !isPasswordReset()}>
            <div class="relative py-2">
              <div class="absolute inset-0 flex items-center">
                <div class="w-full border-t border-border/50"></div>
              </div>
              <div class="relative flex justify-center text-xs uppercase">
                <span class="bg-transparent px-3 text-muted-foreground">
                  or continue with
                </span>
              </div>
            </div>
          </Show>

          <Show when={!isCreatingAccount() && !isPasswordReset()}>
            <div class="flex flex-col gap-3">
              <For each={signInOptions}>
                {(option) => (
                  <Button
                    variant="outline"
                    class={authSecondaryButtonClass}
                    onClick={option.onClick}
                    aria-label={option.ariaLabel}
                  >
                    <Dynamic component={option.icon} class="mr-3 h-5 w-5" />{" "}
                    {option.label}
                  </Button>
                )}
              </For>
            </div>
          </Show>

          <Show when={!isPasswordReset()}>
            <p class="pt-2 text-center text-sm">
              {isCreatingAccount()
                ? "Already have an account?"
                : "Don't have an account?"}
              <button
                onClick={() => {
                  setIsCreatingAccount(!isCreatingAccount())
                  setVerificationMessage("")
                }}
                class="ml-1 font-medium text-link transition-colors hover:text-link/90"
              >
                {isCreatingAccount() ? "Sign in here" : "Create one here"}
              </button>
            </p>
          </Show>

          <Show when={verificationMessage()}>
            <div class="glass-card rounded-lg border border-destructive/25 bg-destructive/10 p-4 text-sm text-destructive">
              <div class="flex items-center gap-3 mb-3">
                <AlertCircle class="h-5 w-5 flex-shrink-0" />
                <span>{verificationMessage()}</span>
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
                  disabled={resendingVerification()}
                  class={authSecondaryButtonClass}
                >
                  {resendingVerification()
                    ? "Sending..."
                    : "Resend Verification Email"}
                </Button>
              </Show>
            </div>
          </Show>

          <Show when={!isPasswordReset()}>
            <p class="pt-2 text-center text-xs text-muted-foreground">
              By signing up, you agree to our{" "}
              <button
                class="font-medium text-link transition-colors hover:text-link/90"
                onClick={() => {
                  setShowTOS(true)
                  setIsViewingTOS(true)
                }}
              >
                Terms of Service
              </button>
            </p>
          </Show>
        </div>
      </>

      <TermsOfServiceDialog
        open={showTOS}
        onOpenChange={(open) => {
          setShowTOS(open)
          if (!open) {
            setIsViewingTOS(false)
            setIsNewSocialUser(false)
          }
        }}
        isNewAccount={
          !isViewingTOS() && (isCreatingAccount() || isNewSocialUser())
        }
        onAccept={handleSignUp}
      />
    </AuthScreenShell>
  )
}

export default Login
