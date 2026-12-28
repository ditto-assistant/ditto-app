import type { User } from "firebase/auth"
import { createSignal, createUniqueId, For, Show, untrack } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PasswordInput } from "@/components/ui/password-input"
import { msg, T, useT, Var } from "@/i18n"
import {
  confirmableProviders,
  describeProviders,
  isCancelledCredentialError,
  mapCredentialError,
  reauthenticateUser,
  type ReauthInput,
} from "@/lib/authCredentials"
import { providerLabel } from "@/lib/authProviders"
import { WalletError } from "@/lib/bittensorWallet"
import { toUserFacingError } from "@/lib/errors"
import { getActiveAuth } from "@/lib/firebase"
import { firebaseErrorCode } from "@/lib/firebaseErrors"

/**
 * Signs the same account in again, with any method it has. The buttons start
 * the sign-in directly from the click, or browsers block its window.
 */
export default function ConfirmIdentityDialog(props: {
  user: User
  onDone: (user: User | null) => void
}) {
  const t = useT()
  const passwordId = createUniqueId()
  const errorId = createUniqueId()
  // Fixed for this question: switching accounts must not confirm another one.
  const user = untrack(() => props.user)
  const methods = describeProviders(user)
  const providers = confirmableProviders(user)
  // The wallet can only sign in to the active account again.
  const wallet =
    methods.isCustomAuthOnly && user.uid === getActiveAuth().currentUser?.uid
  const anyMethod = methods.hasPassword || providers.length > 0 || wallet
  const name = () => user.email || user.displayName || ""
  const walletLabel = () => t(msg("Bittensor wallet"))
  const [password, setPassword] = createSignal("")
  const [shown, setShown] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")

  const confirm = async (input: ReauthInput) => {
    if (busy()) return
    setBusy(true)
    setError("")
    try {
      props.onDone(await reauthenticateUser(user, input))
    } catch (caught) {
      if (!isCancelledCredentialError(caught)) {
        console.error("Confirming the account failed:", caught)
        setError(
          firebaseErrorCode(caught) === "auth/user-mismatch"
            ? t(
                msg(
                  "That's a different account. Try again and choose the right one."
                )
              )
            : caught instanceof WalletError
              ? toUserFacingError(caught, t).message
              : t(mapCredentialError(caught))
        )
      }
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      drawerPriority
      onOpenChange={(open) => {
        if (!open) props.onDone(null)
      }}
    >
      <DialogContent class="sm:max-w-md" data-testid="confirm-identity">
        <DialogHeader>
          <DialogTitle>
            <T>Confirm it's you</T>
          </DialogTitle>
          <DialogDescription>
            <Show
              when={name()}
              fallback={<T>Sign in again to finish this step.</T>}
            >
              <T>
                Sign in to <Var>{name()}</Var> again to finish this step.
              </T>
            </Show>
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-4" aria-busy={busy() ? "true" : "false"}>
          <Show when={methods.hasPassword}>
            <form
              class="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                if (password())
                  void confirm({ kind: "password", password: password() })
              }}
            >
              {/* Tells password managers which account this is. */}
              <input
                type="text"
                autocomplete="username"
                value={user.email ?? ""}
                readonly
                hidden
              />
              <PasswordInput
                id={passwordId}
                label={t(msg("Password"))}
                placeholder={t(msg("Your current password"))}
                value={password()}
                onInput={(event) => setPassword(event.currentTarget.value)}
                showPassword={shown()}
                togglePasswordVisibility={() => setShown(!shown())}
                autoComplete="current-password"
                disabled={busy()}
                describedBy={error() ? errorId : undefined}
              />
              <Button
                type="submit"
                class="min-h-11 w-full"
                disabled={busy() || !password()}
              >
                <T>Continue</T>
              </Button>
            </form>
          </Show>
          <For each={providers} keyed={(id) => id}>
            {(id) => {
              const label = () => providerLabel(id())
              return (
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11 w-full"
                  disabled={busy()}
                  onClick={() =>
                    void confirm({ kind: "oauth", providerID: id() })
                  }
                >
                  <T>
                    Continue with <Var>{label()}</Var>
                  </T>
                </Button>
              )
            }}
          </For>
          <Show when={wallet}>
            <Button
              type="button"
              class="min-h-11 w-full"
              disabled={busy()}
              onClick={() => void confirm({ kind: "bittensor" })}
            >
              <T>
                Continue with <Var>{walletLabel()}</Var>
              </T>
            </Button>
          </Show>
          <Show when={error()}>
            <p id={errorId} role="alert" class="text-sm text-destructive">
              {error()}
            </p>
          </Show>
          <p class="text-xs text-muted-foreground">
            <Show
              when={anyMethod}
              fallback={
                <T>
                  This account can't be confirmed here. Sign out of it, sign in
                  to it again and repeat the step within ten minutes.
                </T>
              }
            >
              <T>
                If none of this works, sign out, sign in again and repeat the
                step within ten minutes.
              </T>
            </Show>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
