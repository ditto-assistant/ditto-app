import { Show } from "solid-js"
import { msg, T, useT, Var } from "@/i18n"
import { oauthClientDisplayName } from "@/lib/oauthConsent"
import type { AuthPageData } from "./contracts"

export default function Login(props: { page: AuthPageData }) {
  const t = useT()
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
      <h1 id="auth-login-title" class="text-2xl font-semibold">
        <T>Sign in with Ditto</T>
      </h1>
      <p class="auth-muted mt-2">
        <T>Sign in to review the application's request.</T>
      </p>
      <Show when={appName()}>
        {(name) => (
          <p class="mt-3 font-medium [overflow-wrap:anywhere]">
            <T>
              Continue to <Var>{name()}</Var>
            </T>
          </p>
        )}
      </Show>
      <Show when={props.page.session?.userID && !props.page.session.canAccess}>
        <p class="auth-error mt-4">
          <T>Verify your email, then sign in again to continue.</T>
        </p>
      </Show>
      <Show when={props.page.error}>
        {(error) => (
          <p role="alert" class="auth-error mt-4">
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
      >
        <input type="hidden" name="csrfToken" value={props.page.csrfToken} />
        <input type="hidden" name="returnTo" value={props.page.returnTo} />
        <div class="mt-5 grid gap-2">
          <button
            class="auth-button auth-button-secondary w-full"
            type="button"
            data-auth-provider="google"
          >
            <T>Continue with Google</T>
          </button>
          <button
            class="auth-button auth-button-secondary w-full"
            type="button"
            data-auth-provider="github"
          >
            <T>Continue with GitHub</T>
          </button>
          <button
            class="auth-button auth-button-secondary w-full"
            type="button"
            data-auth-provider="apple"
          >
            <T>Continue with Apple</T>
          </button>
          <button
            class="auth-button auth-button-secondary w-full"
            type="button"
            data-auth-provider="twitter"
          >
            <T>Continue with X</T>
          </button>
          <Show when={props.page.microsoftEnabled}>
            <button
              class="auth-button auth-button-secondary w-full"
              type="button"
              data-auth-provider="microsoft"
            >
              <T>Continue with Microsoft</T>
            </button>
          </Show>
        </div>
        <label class="auth-field" for="auth-email">
          <span>
            <T>Email</T>
          </span>
          <input
            id="auth-email"
            class="auth-input"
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
          <input
            id="auth-password"
            class="auth-input"
            name="password"
            type="password"
            autocomplete="current-password"
            minlength={6}
            maxlength={4096}
            required
          />
        </label>
        <p data-auth-status role="status" hidden class="auth-error mt-4" />
        <button
          class="auth-button mt-4 w-full"
          type="submit"
          name="intent"
          value="signin"
        >
          <T>Sign in</T>
        </button>
        <button
          class="auth-button auth-button-secondary mt-2 w-full"
          type="button"
          data-auth-resend
          hidden
        >
          <T>Resend verification email</T>
        </button>
        <details class="mt-5 border-t border-border pt-3">
          <summary class="flex items-center text-sm">
            <T>Create an account with email</T>
          </summary>
          <label class="auth-field" for="auth-first-name">
            <span>
              <T>First name</T>
            </span>
            <input
              id="auth-first-name"
              class="auth-input"
              name="firstName"
              autocomplete="given-name"
              maxlength={100}
            />
          </label>
          <label class="auth-field" for="auth-last-name">
            <span>
              <T>Last name</T>
            </span>
            <input
              id="auth-last-name"
              class="auth-input"
              name="lastName"
              autocomplete="family-name"
              maxlength={100}
            />
          </label>
          <button
            class="auth-button auth-button-secondary mt-2 w-full"
            type="submit"
            name="intent"
            value="signup"
          >
            <T>Create account</T>
          </button>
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
