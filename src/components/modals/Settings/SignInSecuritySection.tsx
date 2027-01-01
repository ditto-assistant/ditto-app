import { KeyRound, Mail } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js"
import { toast } from "@/lib/toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PasswordInput } from "@/components/ui/password-input"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import {
  canUnlinkSignInProvider,
  changeEmail,
  changePassword,
  createPassword,
  describeProviders,
  isCancelledCredentialError,
  linkableFederatedProviders,
  linkSignInProvider,
  mapCredentialError,
  providerLabel,
  ReauthCancelledError,
  type ReauthInput,
  ReauthUnavailableError,
  sendEmailSignInLinkToSelf,
  sendPasswordResetToSelf,
  type SignInProviderID,
  unlinkSignInProvider,
} from "@/lib/authCredentials"
import { emailLinkSignInAvailable } from "@/lib/emailLinkSignIn"
import { getActiveAccountID } from "@/lib/firebase"
import type { FederatedProviderID } from "@/lib/authProviders"
import type { JSX } from "@solidjs/web"

const MIN_PASSWORD_LENGTH = 6

type Mode = "idle" | "email" | "password" | "createPassword"

type PendingReauth =
  | {
      kind: "password"
      resolve: (input: ReauthInput) => void
      reject: (error: unknown) => void
    }
  | {
      kind: "oauth"
      providerID: FederatedProviderID
      resolve: (input: ReauthInput) => void
      reject: (error: unknown) => void
    }
  | {
      kind: "bittensor"
      resolve: (input: ReauthInput) => void
      reject: (error: unknown) => void
    }

const emptyForm = () => ({
  newEmail: "",
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
})

export const SignInSecuritySection: Component<{
  /**
   * Email from the Ditto profile, used only when Firebase has none. Passed in
   * rather than read here so this section adds no query read to the Settings
   * surface.
   */
  fallbackEmail?: Accessor<string | undefined>
}> = (props) => {
  const t = useT()
  const { user: authUser, refreshUser } = useAuth()

  // Firebase mutates the SAME User instance on link/unlink and only notifies
  // its auth listeners when the uid changes, so `authUser()` never re-emits
  // after a credential change — and the signal's default equality would
  // suppress a same-reference set anyway. The instance itself IS up to date, so
  // bumping this after a successful operation re-reads it. Without this the
  // card still offers "Set a password" after one succeeded, and a second
  // attempt reports provider-already-linked while pointing at a "Change
  // password" button that is not rendered.
  const [credentialVersion, setCredentialVersion] = createSignal(0)
  const providers = createMemo(() => {
    credentialVersion()
    return describeProviders(authUser())
  })
  const email = () => providers().email || props.fallbackEmail?.() || ""

  const [mode, setMode] = createSignal<Mode>("idle")
  const [form, setForm] = createStore(emptyForm())
  // Kept separate from `pendingReauth` on purpose: one means "an operation is
  // in flight", the other means "blocked until the user confirms". Merging them
  // would make the confirmation step impossible to cancel.
  const [submitting, setSubmitting] = createSignal(false)
  const [pendingReauth, setPendingReauth] = createSignal<PendingReauth | null>(
    null
  )
  const [reauthPassword, setReauthPassword] = createSignal("")
  const [formError, setFormError] = createSignal("")
  const [pendingEmail, setPendingEmail] = createSignal("")
  const [showCurrent, setShowCurrent] = createSignal(false)
  const [showNew, setShowNew] = createSignal(false)
  const [pendingUnlink, setPendingUnlink] = createSignal<{
    providerID: SignInProviderID
    uid: string
    accountID: string
  } | null>(null)

  const closeForm = () => {
    setMode("idle")
    setForm(() => emptyForm())
    setFormError("")
    setShowCurrent(false)
    setShowNew(false)
  }

  const openForm = (next: Mode) => {
    setForm(() => emptyForm())
    setFormError("")
    setMode(next)
  }

  /**
   * Supplies the credential Firebase asks for when it wants a recent login.
   *
   * A password user has already typed it into the form, so this resolves
   * immediately and no extra step is ever shown. An OAuth-only user has nothing
   * to type, so the promise stays pending while a confirm button is rendered.
   */
  const resolveReauth = (): Promise<ReauthInput> => {
    const summary = providers()
    if (summary.hasPassword) {
      if (!form.currentPassword) {
        return Promise.reject(
          Object.assign(new Error("missing password"), {
            code: "auth/missing-password",
          })
        )
      }
      return Promise.resolve({
        kind: "password",
        password: form.currentPassword,
      })
    }

    const providerID = summary.federated[0]
    if (providerID) {
      return new Promise<ReauthInput>((resolve, reject) => {
        setPendingReauth({ kind: "oauth", providerID, resolve, reject })
      })
    }

    if (summary.isCustomAuthOnly) {
      return new Promise<ReauthInput>((resolve, reject) => {
        setPendingReauth({ kind: "bittensor", resolve, reject })
      })
    }

    return Promise.reject(new ReauthUnavailableError())
  }

  const resolveLinkReauth = (): Promise<ReauthInput> => {
    const summary = providers()
    if (summary.hasPassword) {
      setShowCurrent(false)
      setReauthPassword("")
      return new Promise<ReauthInput>((resolve, reject) => {
        setPendingReauth({ kind: "password", resolve, reject })
      })
    }
    return resolveReauth()
  }

  const confirmReauth = () => {
    const pending = pendingReauth()
    if (!pending) return
    if (pending.kind === "password") {
      const password = reauthPassword()
      if (!password) return
      setShowCurrent(false)
      setReauthPassword("")
      setPendingReauth(null)
      pending.resolve({ kind: "password", password })
      return
    }
    setPendingReauth(null)
    if (pending.kind === "bittensor") {
      pending.resolve({ kind: "bittensor" })
      return
    }
    pending.resolve({ kind: "oauth", providerID: pending.providerID })
  }

  const cancelReauth = () => {
    const pending = pendingReauth()
    if (!pending) return
    setShowCurrent(false)
    setReauthPassword("")
    setPendingReauth(null)
    pending.reject(new ReauthCancelledError())
  }

  const run = async (action: () => Promise<void>) => {
    setSubmitting(true)
    setFormError("")
    try {
      await action()
    } catch (error) {
      setPendingReauth(null)
      if (isCancelledCredentialError(error)) return
      console.error("Credential operation failed:", error)
      setFormError(t(mapCredentialError(error)))
    } finally {
      // Even a refused unlink may have refreshed a changed provider list.
      setCredentialVersion((v) => v + 1)
      setSubmitting(false)
    }
  }

  const validatePasswordPair = (): boolean => {
    if (form.newPassword.length < MIN_PASSWORD_LENGTH) {
      setFormError(t(msg("Please use at least 6 characters.")))
      return false
    }
    if (form.newPassword !== form.confirmPassword) {
      setFormError(t(msg("Those passwords don't match.")))
      return false
    }
    return true
  }

  const submitEmail = (event: Event) => {
    event.preventDefault()
    void run(async () => {
      const { pendingEmail: requested } = await changeEmail(
        form.newEmail,
        resolveReauth
      )
      setPendingEmail(requested)
      closeForm()
      toast.success(t(msg("Confirmation link sent. Check your new inbox.")))
    })
  }

  const submitPassword = (event: Event) => {
    event.preventDefault()
    if (!validatePasswordPair()) return
    void run(async () => {
      await changePassword(form.newPassword, resolveReauth)
      closeForm()
      toast.success(t(msg("Password updated.")))
    })
  }

  const submitCreatePassword = (event: Event) => {
    event.preventDefault()
    if (!validatePasswordPair()) return
    void run(async () => {
      const { needsEmailVerification } = await createPassword(
        form.newPassword,
        resolveReauth
      )
      closeForm()
      toast.success(
        t(msg("Password set. You can now sign in with your email."))
      )
      if (needsEmailVerification) {
        toast.info(t(msg("Check your inbox to verify your email address.")))
      }
    })
  }

  const sendResetEmail = () =>
    void run(async () => {
      const { email: sentTo } = await sendPasswordResetToSelf()
      closeForm()
      toast.success(
        t(msg("Password reset link sent. Check your inbox.")) + ` (${sentTo})`
      )
    })

  const sendSignInLink = () =>
    void run(async () => {
      const { email: sentTo } = await sendEmailSignInLinkToSelf()
      toast.success(
        t(msg("Sign-in link sent to {{email}}. Check your inbox."), {
          email: sentTo,
        })
      )
    })

  const linkableProviders = createMemo(() => {
    credentialVersion()
    return linkableFederatedProviders(authUser())
  })

  const linkProvider = (providerID: FederatedProviderID) =>
    void run(async () => {
      await linkSignInProvider(providerID, resolveLinkReauth)
      refreshUser?.()
      toast.success(
        t(msg("{{provider}} added as a sign-in method."), {
          provider: providerLabel(providerID),
        })
      )
    })

  const busy = () => submitting() || !!pendingReauth()

  const canRemove = (providerID: SignInProviderID) => {
    credentialVersion()
    return canUnlinkSignInProvider(authUser(), providerID)
  }
  const requestUnlink = (providerID: SignInProviderID) => {
    const user = authUser()
    if (!user || !canRemove(providerID)) return
    setFormError("")
    setPendingUnlink({
      providerID,
      uid: user.uid,
      accountID: getActiveAccountID(),
    })
  }
  const confirmUnlink = () => {
    const target = pendingUnlink()
    if (!target) return
    void run(async () => {
      await unlinkSignInProvider(target.providerID, target)
      setPendingUnlink(null)
      toast.success(t(msg("Sign-in method removed.")))
    })
  }
  const signInMethod = (providerID: SignInProviderID) => {
    const label =
      providerID === "password" ? t(msg("Password")) : providerLabel(providerID)
    return (
      <div class="flex items-center gap-1">
        <Badge variant="outline">{label}</Badge>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="min-h-11"
          disabled={
            busy() ||
            mode() !== "idle" ||
            !!pendingUnlink() ||
            !canRemove(providerID)
          }
          aria-label={t(msg("Remove {{provider}} sign-in"), {
            provider: label,
          })}
          onClick={() => requestUnlink(providerID)}
        >
          <T>Remove</T>
        </Button>
      </div>
    )
  }

  return (
    <Show when={authUser()}>
      <Card class="gap-4 rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-0">
          <CardTitle class="flex items-center gap-2 text-base">
            <KeyRound class="h-4 w-4 text-muted-foreground" />
            <T>Sign-in &amp; security</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="flex items-center gap-2 text-sm font-medium">
                <Mail class="h-4 w-4 text-muted-foreground" />
                <T>Email</T>
              </p>
              <p class="mt-1 truncate text-sm text-muted-foreground">
                {email() || t(msg("No email address"))}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Show when={providers().email && emailLinkSignInAvailable()}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="min-h-11"
                  disabled={busy()}
                  onClick={sendSignInLink}
                >
                  <T>Email sign-in link</T>
                </Button>
              </Show>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11"
                disabled={busy()}
                onClick={() =>
                  mode() === "email" ? closeForm() : openForm("email")
                }
              >
                <Show when={email()} fallback={<T>Add email</T>}>
                  <T>Change email</T>
                </Show>
              </Button>
            </div>
          </div>

          <Show when={pendingEmail()}>
            {(requested) => (
              <p
                class="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground"
                aria-live="polite"
              >
                <Show
                  when={email()}
                  fallback={
                    <T>
                      We sent a confirmation link to <Var>{requested()}</Var>.
                      Your email is added once you open that link. If that
                      address already belongs to a Ditto account, you won't
                      receive a link.
                    </T>
                  }
                >
                  <T>
                    We sent a confirmation link to <Var>{requested()}</Var>.
                    Your email changes only after you open that link. If that
                    address already belongs to a Ditto account, you won't
                    receive a link.
                  </T>
                </Show>
              </p>
            )}
          </Show>

          <Show when={mode() === "email"}>
            <form onSubmit={submitEmail} class="space-y-3 border-t pt-4">
              <div class="space-y-2">
                <Label class="block" for="new-email">
                  <Show when={email()} fallback={<T>Email address</T>}>
                    <T>New email address</T>
                  </Show>
                </Label>
                <Input
                  id="new-email"
                  type="email"
                  required
                  autocomplete="email"
                  value={form.newEmail}
                  disabled={busy()}
                  aria-describedby={
                    formError() ? "credential-error" : undefined
                  }
                  onInput={(e) =>
                    setForm((state) => {
                      state.newEmail = e.currentTarget.value
                    })
                  }
                  class="h-11 rounded-md bg-input px-3 shadow-none"
                />
              </div>
              <Show when={providers().hasPassword}>
                <PasswordInput
                  id="email-current-password"
                  label={t(msg("Current password"))}
                  placeholder={t(msg("Your current password"))}
                  value={form.currentPassword}
                  onInput={(e) =>
                    setForm((state) => {
                      state.currentPassword = e.currentTarget.value
                    })
                  }
                  showPassword={showCurrent()}
                  togglePasswordVisibility={() =>
                    setShowCurrent(!showCurrent())
                  }
                  autoComplete="current-password"
                  disabled={busy()}
                  required
                  describedBy={formError() ? "credential-error" : undefined}
                />
              </Show>
              <FormFooter
                error={formError}
                busy={busy}
                submitLabel={t(msg("Send confirmation link"))}
                onCancel={closeForm}
              />
            </form>
          </Show>

          <div class="border-t pt-4">
            <p class="text-sm font-medium">
              <T>Sign-in methods</T>
            </p>
            <div class="mt-2 flex flex-wrap gap-2">
              <Show when={providers().hasPassword}>
                {signInMethod("password")}
              </Show>
              <For each={providers().federated}>
                {(providerID) => signInMethod(providerID)}
              </For>
              <Show when={providers().isCustomAuthOnly}>
                <Badge variant="outline">
                  <T>Bittensor wallet</T>
                </Badge>
              </Show>
            </div>
            <Show when={linkableProviders().length > 0}>
              <div class="mt-3 space-y-2">
                <p class="text-xs text-muted-foreground">
                  <T>
                    Add another way to sign in to this account across devices:
                  </T>
                </p>
                <div class="flex flex-wrap gap-2">
                  <For each={linkableProviders()}>
                    {(providerID) => (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        class="min-h-11"
                        disabled={
                          busy() || mode() !== "idle" || !!pendingUnlink()
                        }
                        onClick={() => linkProvider(providerID)}
                      >
                        <T>
                          Add <Var>{providerLabel(providerID)}</Var>
                        </T>
                      </Button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <Show when={mode() === "idle" && !pendingUnlink() && formError()}>
              <p role="alert" class="mt-2 text-sm text-destructive">
                {formError()}
              </p>
            </Show>
            <Show
              when={
                (providers().hasPassword && !canRemove("password")) ||
                providers().federated.some(
                  (providerID) => !canRemove(providerID)
                )
              }
            >
              <p class="mt-2 text-xs text-muted-foreground">
                <T>
                  Some sign-in methods can only be removed after you add another
                  available method.
                </T>
              </p>
            </Show>
            <Show when={pendingUnlink()}>
              {(target) => (
                <div
                  class="mt-3 space-y-3"
                  role="group"
                  aria-label={t(msg("Confirm sign-in method removal"))}
                >
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Remove{" "}
                      <Var>
                        {target().providerID === "password"
                          ? t(msg("Password"))
                          : providerLabel(target().providerID)}
                      </Var>{" "}
                      as a sign-in method? Signing in with it again may create a
                      separate account.
                    </T>
                  </p>
                  <Show when={formError()}>
                    <p role="alert" class="text-sm text-destructive">
                      {formError()}
                    </p>
                  </Show>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      class="min-h-11"
                      disabled={busy()}
                      onClick={confirmUnlink}
                    >
                      <T>Remove sign-in method</T>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="min-h-11"
                      disabled={busy()}
                      onClick={() => {
                        setPendingUnlink(null)
                        setFormError("")
                      }}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                </div>
              )}
            </Show>
          </div>

          <div class="border-t pt-4">
            <Switch>
              <Match when={providers().hasPassword}>
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="min-w-0">
                    <p class="text-sm font-medium">
                      <T>Password</T>
                    </p>
                    <p class="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                      <T>
                        Changing your password signs you out of other devices
                        and browser sessions.
                      </T>
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    disabled={busy()}
                    onClick={() =>
                      mode() === "password" ? closeForm() : openForm("password")
                    }
                  >
                    <T>Change password</T>
                  </Button>
                </div>
              </Match>
              <Match when={providers().canSetPassword}>
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="min-w-0">
                    <p class="text-sm font-medium">
                      <T>Set a password</T>
                    </p>
                    <p class="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                      <T>
                        Add a password so you can sign in with your email
                        address as well as your existing provider.
                      </T>
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    disabled={busy()}
                    onClick={() =>
                      mode() === "createPassword"
                        ? closeForm()
                        : openForm("createPassword")
                    }
                  >
                    <T>Set a password</T>
                  </Button>
                </div>
              </Match>
              <Match when={!providers().hasPassword}>
                <div class="min-w-0">
                  <p class="text-sm font-medium">
                    <T>Set a password</T>
                  </p>
                  <p class="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                    <T>
                      Add an email address to this account first. A password
                      needs one to sign in with.
                    </T>
                  </p>
                </div>
              </Match>
            </Switch>

            <Show when={mode() === "password" || mode() === "createPassword"}>
              <form
                onSubmit={
                  mode() === "password" ? submitPassword : submitCreatePassword
                }
                class="mt-4 space-y-3"
              >
                {/* Anchors the credential for password managers, which otherwise
                    associate the new password with the wrong account. */}
                <input
                  type="text"
                  name="username"
                  autocomplete="username"
                  value={email()}
                  readonly
                  hidden
                  aria-hidden="true"
                  tabindex={-1}
                />
                <Show when={mode() === "createPassword"}>
                  <p class="text-xs leading-5 text-muted-foreground">
                    <T>
                      You'll sign in with <Var>{email()}</Var>.
                    </T>
                  </p>
                </Show>
                <Show when={mode() === "password"}>
                  <PasswordInput
                    id="current-password"
                    label={t(msg("Current password"))}
                    placeholder={t(msg("Your current password"))}
                    value={form.currentPassword}
                    onInput={(e) =>
                      setForm((state) => {
                        state.currentPassword = e.currentTarget.value
                      })
                    }
                    showPassword={showCurrent()}
                    togglePasswordVisibility={() =>
                      setShowCurrent(!showCurrent())
                    }
                    autoComplete="current-password"
                    disabled={busy()}
                    describedBy={formError() ? "credential-error" : undefined}
                  />
                </Show>
                <PasswordInput
                  id="new-password"
                  label={t(msg("New password"))}
                  placeholder={t(msg("At least 6 characters"))}
                  value={form.newPassword}
                  onInput={(e) =>
                    setForm((state) => {
                      state.newPassword = e.currentTarget.value
                    })
                  }
                  showPassword={showNew()}
                  togglePasswordVisibility={() => setShowNew(!showNew())}
                  autoComplete="new-password"
                  disabled={busy()}
                  required
                  describedBy={formError() ? "credential-error" : undefined}
                />
                <PasswordInput
                  id="confirm-password"
                  label={t(msg("Confirm new password"))}
                  placeholder={t(msg("Re-enter your new password"))}
                  value={form.confirmPassword}
                  onInput={(e) =>
                    setForm((state) => {
                      state.confirmPassword = e.currentTarget.value
                    })
                  }
                  showPassword={showNew()}
                  togglePasswordVisibility={() => setShowNew(!showNew())}
                  autoComplete="new-password"
                  disabled={busy()}
                  required
                  describedBy={formError() ? "credential-error" : undefined}
                />
                <FormFooter
                  error={formError}
                  busy={busy}
                  submitLabel={
                    mode() === "password"
                      ? t(msg("Update password"))
                      : t(msg("Set password"))
                  }
                  onCancel={closeForm}
                >
                  <Show when={mode() === "password"}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="min-h-11"
                      disabled={busy()}
                      onClick={sendResetEmail}
                    >
                      <T>Email me a reset link instead</T>
                    </Button>
                  </Show>
                </FormFooter>
              </form>
            </Show>
          </div>

          <Show when={pendingReauth()}>
            {(pending) => {
              const current = () => pending()
              const label = () => {
                const entry = current()
                if (entry.kind === "bittensor") {
                  return t(msg("Bittensor wallet"))
                }
                if (entry.kind === "oauth") {
                  return providerLabel(entry.providerID)
                }
                return t(msg("Password"))
              }
              return (
                <div class="space-y-2 rounded-md border border-dashed p-3">
                  <p class="text-sm font-medium">
                    <T>Confirm it's you</T>
                  </p>
                  <Show
                    when={current().kind === "password"}
                    fallback={
                      <>
                        <p class="text-xs leading-5 text-muted-foreground">
                          <T>
                            For your security, sign in again with{" "}
                            <Var>{label()}</Var> to finish this change.
                          </T>
                        </p>
                        <div class="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            class="min-h-11"
                            onClick={confirmReauth}
                          >
                            <T>
                              Continue with <Var>{label()}</Var>
                            </T>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="min-h-11"
                            onClick={cancelReauth}
                          >
                            <T>Not now</T>
                          </Button>
                        </div>
                      </>
                    }
                  >
                    <p class="text-xs leading-5 text-muted-foreground">
                      <T>
                        For your security, enter your password to finish this
                        change.
                      </T>
                    </p>
                    <form
                      class="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        confirmReauth()
                      }}
                    >
                      <PasswordInput
                        id="reauth-current-password"
                        label={t(msg("Current password"))}
                        placeholder={t(msg("Your current password"))}
                        value={reauthPassword()}
                        onInput={(e) =>
                          setReauthPassword(e.currentTarget.value)
                        }
                        showPassword={showCurrent()}
                        togglePasswordVisibility={() =>
                          setShowCurrent(!showCurrent())
                        }
                        autoComplete="current-password"
                        required
                      />
                      <div class="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          size="sm"
                          class="min-h-11"
                          disabled={!reauthPassword()}
                        >
                          <T>Continue</T>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          class="min-h-11"
                          onClick={cancelReauth}
                        >
                          <T>Not now</T>
                        </Button>
                      </div>
                    </form>
                  </Show>
                </div>
              )
            }}
          </Show>
        </CardContent>
      </Card>
    </Show>
  )
}

const FormFooter: Component<{
  error: Accessor<string>
  busy: Accessor<boolean>
  submitLabel: string
  onCancel: () => void
  children?: JSX.Element
}> = (props) => (
  <>
    <Show when={props.error()}>
      <p id="credential-error" role="alert" class="text-sm text-destructive">
        {props.error()}
      </p>
    </Show>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" class="min-h-11" disabled={props.busy()}>
        {props.submitLabel}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="min-h-11"
        disabled={props.busy()}
        onClick={props.onCancel}
      >
        <T>Cancel</T>
      </Button>
      {props.children}
    </div>
  </>
)

export default SignInSecuritySection
