import { For, Show } from "solid-js"
import { T } from "@/i18n"
import type { AuthPageData } from "./contracts"

export default function AccountChooser(props: { page: AuthPageData }) {
  const session = () => props.page.session
  return (
    <Show when={session()?.accounts.length}>
      <section
        class="mb-4 rounded-xl border border-border bg-card p-4"
        aria-labelledby="auth-account-heading"
      >
        <h2
          id="auth-account-heading"
          class="text-xs font-medium text-muted-foreground"
        >
          <T>Connecting as</T>
        </h2>
        <Show when={session()?.userID}>
          <p class="mt-1 truncate font-medium">{session()?.email}</p>
        </Show>
        <details class="mt-2">
          <summary class="text-sm underline">
            <T>Switch account</T>
          </summary>
          <div class="mt-3 space-y-2">
            <For each={session()?.accounts || []}>
              {(account) => (
                <form method="post" action="/auth/switch">
                  <input
                    type="hidden"
                    name="csrfToken"
                    value={props.page.csrfToken}
                  />
                  <input
                    type="hidden"
                    name="returnTo"
                    value={props.page.returnTo}
                  />
                  <input type="hidden" name="userID" value={account.userID} />
                  <button
                    class="auth-button auth-button-secondary w-full text-left"
                    type="submit"
                  >
                    {account.displayName || account.email}
                  </button>
                </form>
              )}
            </For>
            <a
              class="auth-button auth-button-secondary w-full"
              href={`/login?redirect=${encodeURIComponent(props.page.returnTo)}&add=1`}
            >
              <T>Add account</T>
            </a>
            <Show when={session()?.userID}>
              <form method="post" action="/auth/logout">
                <input
                  type="hidden"
                  name="csrfToken"
                  value={props.page.csrfToken}
                />
                <input
                  type="hidden"
                  name="returnTo"
                  value={props.page.returnTo}
                />
                <input
                  type="hidden"
                  name="userID"
                  value={session()?.userID || ""}
                />
                <button
                  class="auth-button auth-button-secondary w-full"
                  type="submit"
                >
                  <T>Sign out of this account</T>
                </button>
              </form>
            </Show>
          </div>
        </details>
      </section>
    </Show>
  )
}
