import { For, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"
import {
  SiApple,
  SiGithub,
  SiGoogle,
  SiMicrosoft,
  SiTao,
  SiTwitter,
} from "@/lib/brand-icons"
import { bittensorRefusal } from "@/lib/errors/bittensorRefusal"
import { oauthClientDisplayName } from "@/lib/oauthConsent"
import type { AuthPageData } from "./contracts"

const BITTENSOR_SIGN_IN_ERROR_CODES = [
  "bittensor_wallet_no_extension",
  "bittensor_wallet_no_accounts",
  "bittensor_wallet_rejected",
  "bittensor_wallet_connect_failed",
  "bittensor_wallet_unsupported",
  "bittensor_wallet_bad_signature",
  "bittensor_signature_invalid",
  "bittensor_hotkey_not_allowed",
  "bittensor_address_invalid",
  "bittensor_crypto_type_unsupported",
  "bittensor_crypto_type_mismatch",
  "bittensor_challenge_expired",
  "bittensor_rate_limited",
  "bittensor_signup_rate_limited",
  "bittensor_key_in_use",
  "bittensor_key_not_sign_in",
  "bittensor_key_registered_other_use",
  "bittensor_unavailable",
] as const

/** The auth target's provider order. The client entry dispatches on
 *  `data-auth-provider`; Microsoft is offered only when enabled. */
const PROVIDERS = [
  { id: "google", icon: SiGoogle, label: msg("Continue with Google") },
  { id: "github", icon: SiGithub, label: msg("Continue with GitHub") },
  { id: "apple", icon: SiApple, label: msg("Continue with Apple") },
  { id: "twitter", icon: SiTwitter, label: msg("Continue with X") },
  { id: "microsoft", icon: SiMicrosoft, label: msg("Continue with Microsoft") },
] as const

export default function Login(props: { page: AuthPageData }) {
  const t = useT()
  const taoErrors = () => {
    const map: Record<string, string> = {}
    for (const code of BITTENSOR_SIGN_IN_ERROR_CODES) {
      const verdict = bittensorRefusal(code, t)
      if (verdict) map[code] = `${verdict.title}. ${verdict.message}`
    }
    return JSON.stringify(map)
  }
  const appName = () =>
    props.page.oauth
      ? props.page.oauth.profile?.name ||
        oauthClientDisplayName(
          props.page.oauth.params.client_id || "",
          props.page.oauth.params.redirect_uri
        )
      : props.page.appConsent?.appName
  return (
    <section class="auth-panel" aria-labelledby="auth-login-title">
      <div class="auth-intro">
        <h1 id="auth-login-title" class="auth-title">
          <T>Sign in with Ditto</T>
        </h1>
        <p class="auth-muted mt-2">
          <T>Sign in to review the application's request.</T>
        </p>
        <Show when={appName()}>
          {(name) => (
            <p class="mt-3 text-sm font-semibold [overflow-wrap:anywhere]">
              <T>
                Continue to <Var>{name()}</Var>
              </T>
            </p>
          )}
        </Show>
      </div>
      <Show when={props.page.session?.userID && !props.page.session.canAccess}>
        <p class="auth-error mb-4">
          <T>Verify your email, then sign in again to continue.</T>
        </p>
      </Show>
      <Show when={props.page.error}>
        {(error) => (
          <p role="alert" class="auth-error mb-4">
            {t(error().message)}
            <Show when={error().referenceId}>
              <span class="block text-xs">
                <T>Reference</T> {error().referenceId}
              </span>
            </Show>
          </p>
        )}
      </Show>
      <form
        method="post"
        action="/auth/login"
        data-auth-login
        data-auth-api-url={props.page.apiURL || ""}
        data-auth-failure={t(
          msg(
            "Sign-in could not be completed. Check your sign-in method and try again."
          )
        )}
        data-auth-verify={t(
          msg(
            "Verify your email, then sign in again. You can request another verification email below."
          )
        )}
        data-auth-names={t(
          msg("Enter your first and last name to create an account.")
        )}
        data-auth-reference={t(msg("Reference"))}
        data-auth-tao-choose-wallet={t(
          msg("Choose a wallet extension to continue:")
        )}
        data-auth-tao-choose-account={t(msg("Choose your Bittensor coldkey:"))}
        data-auth-tao-cancel={t(msg("Cancel"))}
        data-auth-tao-errors={taoErrors()}
      >
        <input type="hidden" name="csrfToken" value={props.page.csrfToken} />
        <input type="hidden" name="returnTo" value={props.page.returnTo} />
        <div class="grid gap-2 sm:gap-3">
          <Button
            variant="outline"
            class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none [&[hidden]]:hidden"
            type="button"
            data-auth-bittensor
            hidden
          >
            <SiTao class="h-4 w-4" aria-hidden="true" />
            <T>Sign in with TAO</T>
          </Button>
          <div
            data-auth-bittensor-panel
            hidden
            class="space-y-2 rounded-md border border-border bg-muted/35 p-3 [&[hidden]]:hidden"
          />
          <For
            each={PROVIDERS.filter(
              (provider) =>
                provider.id !== "microsoft" || props.page.microsoftEnabled
            )}
          >
            {(provider) => (
              <Button
                variant="outline"
                class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
                type="button"
                data-auth-provider={provider.id}
              >
                <Dynamic
                  component={provider.icon}
                  class="h-4 w-4"
                  aria-hidden="true"
                />
                {t(provider.label)}
              </Button>
            )}
          </For>
        </div>
        <p class="auth-divider" aria-hidden="true">
          <T>or</T>
        </p>
        <label class="auth-field" for="auth-email">
          <span>
            <T>Email</T>
          </span>
          <Input
            id="auth-email"
            class="h-11 px-3 shadow-none"
            name="email"
            type="email"
            autocomplete="username"
            value={props.page.session?.email || ""}
            maxlength={320}
            required
          />
        </label>
        <label class="auth-field" for="auth-password">
          <span>
            <T>Password</T>
          </span>
          <Input
            id="auth-password"
            class="h-11 px-3 shadow-none"
            name="password"
            type="password"
            autocomplete="current-password"
            minlength={6}
            maxlength={4096}
            required
          />
        </label>
        <p data-auth-status role="status" hidden class="auth-error mt-4" />
        <Button
          class="mt-5 h-11 w-full rounded-md font-semibold"
          type="submit"
          name="intent"
          value="signin"
        >
          <T>Sign in</T>
        </Button>
        <Button
          variant="outline"
          class="mt-2 h-11 w-full rounded-md font-semibold [&[hidden]]:hidden"
          type="button"
          data-auth-resend
          hidden
        >
          <T>Resend verification email</T>
        </Button>
        <details class="mt-5 border-t border-border pt-3">
          <summary class="flex items-center justify-center text-sm font-semibold">
            <T>Create an account with email</T>
          </summary>
          <label class="auth-field" for="auth-first-name">
            <span>
              <T>First name</T>
            </span>
            <Input
              id="auth-first-name"
              class="h-11 px-3 shadow-none"
              name="firstName"
              autocomplete="given-name"
              maxlength={100}
            />
          </label>
          <label class="auth-field" for="auth-last-name">
            <span>
              <T>Last name</T>
            </span>
            <Input
              id="auth-last-name"
              class="h-11 px-3 shadow-none"
              name="lastName"
              autocomplete="family-name"
              maxlength={100}
            />
          </label>
          <Button
            variant="outline"
            class="mt-4 h-11 w-full rounded-md font-semibold"
            type="submit"
            name="intent"
            value="signup"
          >
            <T>Create account</T>
          </Button>
        </details>
        <noscript>
          <p class="auth-muted mt-4">
            <T>
              Enable JavaScript to sign in. Existing browser sessions can review
              and submit consent without JavaScript.
            </T>
          </p>
        </noscript>
      </form>
    </section>
  )
}
