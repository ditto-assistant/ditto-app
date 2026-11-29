import { useLocation, useNavigate } from "@solidjs/router"
import {
  applyActionCode,
  checkActionCode,
  confirmPasswordReset,
  sendPasswordResetEmail,
  verifyPasswordResetCode,
} from "firebase/auth"
import { AlertCircle, CheckCircle, Loader2 } from "lucide-solid"
import {
  createSignal,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { LanguageMenu } from "@/components/LanguageMenu"
import { Wordmark } from "@/components/shell/Brand"
import "@/components/shell/auth.css"
import { Button } from "@/components/ui/button"
import { PasswordInput } from "@/components/ui/password-input"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import {
  mapAuthActionError,
  parseAuthActionParams,
  safeContinueDestination,
  signInLinkLoginDestination,
} from "@/lib/authAction"
import { withActionCodeSettingsFallback } from "@/lib/authActionCodeSettings"
import { auth, getActiveAuth } from "@/lib/firebase"
import { remintActiveSession } from "@/lib/sharedSession"
import { toast } from "@/lib/toast"

const MIN_PASSWORD_LENGTH = 6

type ActionState = "loading" | "reset-form" | "success" | "error"

/**
 * Branded Ditto handler for Firebase Auth out-of-band email links
 * (`/auth/action?mode=...&oobCode=...`), replacing Firebase's default
 * `ditto-app-dev.firebaseapp.com/__/auth/action` page.
 *
 * Configure Firebase Authentication → Templates → Custom Action URL to
 * `https://app.heyditto.ai/auth/action` to route password resets, email
 * verifications, email changes, account recovery, and email sign-in links here.
 */
const AuthAction = () => {
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const { refreshUser } = useAuth()

  // Snapshot the query string once at mount before we scrub the one-time
  // `oobCode` credential from the address bar.
  const initialSearch = location.search || window.location.search
  const initialParams = parseAuthActionParams(initialSearch)
  const continueDestination = safeContinueDestination(
    initialParams.continueUrl,
    window.location.origin
  )

  const [state, setState] = createSignal<ActionState>("loading")
  const [accountEmail, setAccountEmail] = createSignal("")
  const [errorMessage, setErrorMessage] = createSignal("")
  const [newPassword, setNewPassword] = createSignal("")
  const [confirmPassword, setConfirmPassword] = createSignal("")
  const [showNewPassword, setShowNewPassword] = createSignal(false)
  const [showConfirmPassword, setShowConfirmPassword] = createSignal(false)
  const [formError, setFormError] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [recoveryResetSent, setRecoveryResetSent] = createSignal(false)

  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const scrubCodeFromURL = () => {
    navigate("/auth/action", { replace: true })
  }

  const refreshSignedInUser = async () => {
    const active = getActiveAuth().currentUser
    if (!active) return
    try {
      await active.reload()
      await active.getIdToken(true)
      await remintActiveSession(active, { forceRefresh: false })
      refreshUser?.()
    } catch {
      // Best-effort refresh; the action code itself already succeeded.
    }
  }

  const goContinue = (fallbackPath = "/login") => {
    if (continueDestination?.kind === "external") {
      window.location.assign(continueDestination.href)
      return
    }
    if (continueDestination?.kind === "internal") {
      navigate(continueDestination.path)
      return
    }
    navigate(fallbackPath)
  }

  onSettled(() => {
    const { mode, oobCode } = initialParams
    if (!mode || !oobCode) {
      if (initialSearch) scrubCodeFromURL()
      setErrorMessage(
        t(
          msg(
            "This link is missing required details. Request a new email from Ditto."
          )
        )
      )
      setState("error")
      return
    }

    if (mode === "signIn") {
      navigate(
        signInLinkLoginDestination(initialSearch, window.location.origin),
        {
          replace: true,
        }
      )
      return
    }

    void (async () => {
      try {
        if (mode === "resetPassword") {
          const email = await verifyPasswordResetCode(auth, oobCode)
          if (disposed) return
          scrubCodeFromURL()
          setAccountEmail(email)
          setState("reset-form")
          return
        }

        if (mode === "verifyEmail" || mode === "verifyAndChangeEmail") {
          await applyActionCode(auth, oobCode)
          if (disposed) return
          scrubCodeFromURL()
          await refreshSignedInUser()
          if (disposed) return
          setState("success")
          return
        }

        if (mode === "recoverEmail") {
          const info = await checkActionCode(auth, oobCode)
          const restoredEmail = info.data.email ?? ""
          await applyActionCode(auth, oobCode)
          if (disposed) return
          scrubCodeFromURL()
          setAccountEmail(restoredEmail)
          await refreshSignedInUser()
          if (disposed) return
          setState("success")
          return
        }
      } catch (error) {
        if (disposed) return
        scrubCodeFromURL()
        setErrorMessage(t(mapAuthActionError(error, mode)))
        setState("error")
      }
    })()
  })

  const handleConfirmReset = async (event: Event) => {
    event.preventDefault()
    if (submitting()) return
    setFormError("")

    if (newPassword().length < MIN_PASSWORD_LENGTH) {
      setFormError(t(msg("Please use at least 6 characters.")))
      return
    }
    if (newPassword() !== confirmPassword()) {
      setFormError(t(msg("Those passwords don't match.")))
      return
    }

    setSubmitting(true)
    try {
      await confirmPasswordReset(auth, initialParams.oobCode, newPassword())
      if (disposed) return
      setNewPassword("")
      setConfirmPassword("")
      setState("success")
    } catch (error) {
      if (disposed) return
      setFormError(t(mapAuthActionError(error, "resetPassword")))
    } finally {
      if (!disposed) setSubmitting(false)
    }
  }

  const handleSendRecoveryReset = async () => {
    const email = accountEmail()
    if (!email || submitting() || recoveryResetSent()) return
    setSubmitting(true)
    try {
      await withActionCodeSettingsFallback((settings) =>
        sendPasswordResetEmail(auth, email, settings)
      )
      if (disposed) return
      setRecoveryResetSent(true)
      toast.success(t(msg("Password reset email sent! Check your inbox.")))
    } catch (error) {
      if (disposed) return
      toast.error(t(mapAuthActionError(error, "resetPassword")))
    } finally {
      if (!disposed) setSubmitting(false)
    }
  }

  const heading = () => {
    if (state() === "loading") {
      switch (initialParams.mode) {
        case "resetPassword":
          return <T>Checking your reset link</T>
        case "verifyEmail":
          return <T>Verifying your email</T>
        case "verifyAndChangeEmail":
          return <T>Updating your email</T>
        case "recoverEmail":
          return <T>Restoring your email</T>
        default:
          return <T>Opening your link</T>
      }
    }
    if (state() === "reset-form") {
      return <T>Choose a new password</T>
    }
    if (state() === "success") {
      switch (initialParams.mode) {
        case "resetPassword":
          return <T>Password updated</T>
        case "verifyEmail":
          return <T>Email verified</T>
        case "verifyAndChangeEmail":
          return <T>Email address updated</T>
        case "recoverEmail":
          return <T>Email address restored</T>
        default:
          return <T>All set</T>
      }
    }
    return <T>Link expired or invalid</T>
  }

  const subtitle = () => {
    if (state() === "loading") {
      return <T>Just a moment while we verify this request.</T>
    }
    if (state() === "reset-form") {
      return accountEmail() ? (
        <T>
          Set a new password for{" "}
          <strong class="font-medium text-foreground">
            <Var>{accountEmail()}</Var>
          </strong>
          .
        </T>
      ) : (
        <T>Enter a new password for your Ditto account.</T>
      )
    }
    if (state() === "success") {
      switch (initialParams.mode) {
        case "resetPassword":
          return <T>We updated your password. You can sign in now.</T>
        case "verifyEmail":
          return <T>We confirmed your email. You can use it with Ditto now.</T>
        case "verifyAndChangeEmail":
          return <T>Your Ditto account now uses your new email address.</T>
        case "recoverEmail":
          return accountEmail() ? (
            <T>
              Your account email is back to{" "}
              <strong class="font-medium text-foreground">
                <Var>{accountEmail()}</Var>
              </strong>
              .
            </T>
          ) : (
            <T>We restored your previous email address.</T>
          )
        default:
          return <T>You can continue to Ditto now.</T>
      }
    }
    return <T>Request a fresh link from Ditto to try again.</T>
  }

  return (
    <div
      data-auth-action-root
      class="auth-shell portal-scope flex h-dvh min-h-0 w-full justify-center overflow-y-auto overscroll-contain bg-background px-3 [-webkit-overflow-scrolling:touch] [touch-action:pan-y] sm:px-6"
    >
      <div class="auth-card my-auto w-full max-w-md overflow-hidden rounded-lg border border-border bg-card shadow-surface">
        <div class="auth-header relative border-b border-border bg-muted/35 px-5 py-[clamp(1rem,3dvh,1.75rem)] sm:px-8 sm:py-7">
          <div class="absolute right-2 top-2 sm:right-3 sm:top-3">
            <LanguageMenu placement="bottom-end" context="login" />
          </div>
          <div class="mb-5 flex justify-center text-foreground">
            <Wordmark label="Ditto" />
          </div>
          <h1 class="text-center text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {heading()}
          </h1>
          <p class="mx-auto mt-1.5 max-w-xs text-center text-sm leading-5 text-muted-foreground sm:mt-2 sm:leading-6">
            {subtitle()}
          </p>
        </div>

        <div class="space-y-4 px-5 py-6 sm:px-8 sm:py-8">
          <Switch>
            <Match when={state() === "loading"}>
              <div
                class="flex flex-col items-center gap-3 py-4 text-center"
                role="status"
              >
                <Loader2
                  class="size-7 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                <p class="text-sm text-muted-foreground">
                  <T>Working...</T>
                </p>
              </div>
            </Match>

            <Match when={state() === "reset-form"}>
              <form
                onSubmit={(e) => void handleConfirmReset(e)}
                class="space-y-4"
              >
                <input
                  type="text"
                  name="username"
                  autocomplete="username"
                  value={accountEmail()}
                  readonly
                  hidden
                  aria-hidden="true"
                  tabindex={-1}
                />
                <PasswordInput
                  id="action-new-password"
                  label={t(msg("New password"))}
                  placeholder={t(msg("At least 6 characters"))}
                  value={newPassword()}
                  onInput={(e) => setNewPassword(e.currentTarget.value)}
                  showPassword={showNewPassword()}
                  togglePasswordVisibility={() =>
                    setShowNewPassword(!showNewPassword())
                  }
                  autoComplete="new-password"
                  disabled={submitting()}
                  required
                  describedBy={formError() ? "auth-action-error" : undefined}
                />
                <PasswordInput
                  id="action-confirm-password"
                  label={t(msg("Confirm new password"))}
                  placeholder={t(msg("Re-enter your new password"))}
                  value={confirmPassword()}
                  onInput={(e) => setConfirmPassword(e.currentTarget.value)}
                  showPassword={showConfirmPassword()}
                  togglePasswordVisibility={() =>
                    setShowConfirmPassword(!showConfirmPassword())
                  }
                  autoComplete="new-password"
                  disabled={submitting()}
                  required
                  describedBy={formError() ? "auth-action-error" : undefined}
                />
                <Show when={formError()}>
                  <p
                    id="auth-action-error"
                    role="alert"
                    class="text-sm text-destructive"
                  >
                    {formError()}
                  </p>
                </Show>
                <Button
                  type="submit"
                  class="h-11 w-full rounded-md font-semibold"
                  disabled={submitting()}
                >
                  {submitting() ? (
                    <T>Saving password...</T>
                  ) : (
                    <T>Save new password</T>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  class="w-full"
                  disabled={submitting()}
                  onClick={() => navigate("/login")}
                >
                  <T>Back to sign in</T>
                </Button>
              </form>
            </Match>

            <Match when={state() === "success"}>
              <div class="space-y-4 text-center" role="status">
                <div class="mx-auto flex size-14 items-center justify-center rounded-full border border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]">
                  <CheckCircle class="size-7" aria-hidden="true" />
                </div>
                <Show
                  when={initialParams.mode === "recoverEmail" && accountEmail()}
                >
                  <p class="text-xs leading-5 text-muted-foreground">
                    <T>
                      If you didn't ask to change your email, reset your
                      password to keep your account secure.
                    </T>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 w-full rounded-md font-semibold"
                    disabled={submitting() || recoveryResetSent()}
                    onClick={() => void handleSendRecoveryReset()}
                  >
                    {recoveryResetSent() ? (
                      <T>Reset link sent</T>
                    ) : submitting() ? (
                      <T>Sending reset link...</T>
                    ) : (
                      <T>Send password reset link</T>
                    )}
                  </Button>
                </Show>
                <Button
                  type="button"
                  class="h-11 w-full rounded-md font-semibold"
                  onClick={() =>
                    goContinue(
                      initialParams.mode === "resetPassword" ||
                        initialParams.mode === "recoverEmail"
                        ? "/login"
                        : "/"
                    )
                  }
                >
                  {initialParams.mode === "resetPassword" ||
                  initialParams.mode === "recoverEmail" ? (
                    <T>Continue to sign in</T>
                  ) : (
                    <T>Continue to Ditto</T>
                  )}
                </Button>
              </div>
            </Match>

            <Match when={state() === "error"}>
              <div class="space-y-4 text-center" role="alert">
                <div class="mx-auto flex size-14 items-center justify-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive">
                  <AlertCircle class="size-7" aria-hidden="true" />
                </div>
                <p class="text-sm leading-6 text-muted-foreground">
                  {errorMessage()}
                </p>
                <Button
                  type="button"
                  class="h-11 w-full rounded-md font-semibold"
                  onClick={() => navigate("/login")}
                >
                  <T>Back to sign in</T>
                </Button>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </div>
  )
}

export default AuthAction
