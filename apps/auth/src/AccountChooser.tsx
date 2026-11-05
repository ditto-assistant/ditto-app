import { For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import type { AuthPageData } from "./contracts"

export default function AccountChooser(props: { page: AuthPageData }) {
  const session = () => props.page.session
  return (
    <Show when={session()?.accounts.length}>
      <section
        class="auth-tile mx-5 mt-5 p-4 sm:mx-8"
        aria-labelledby="auth-account-heading"
      >
        <h2
          id="auth-account-heading"
          class="text-xs font-semibold text-muted-foreground"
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
                  <Button
                    variant="outline"
                    class="h-11 w-full justify-start rounded-md border-border bg-input font-medium shadow-none"
                    type="submit"
                  >
                    {account.displayName || account.email}
                  </Button>
                </form>
              )}
            </For>
            <Button
              as="a"
              variant="outline"
              class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
              href={`/login?redirect=${encodeURIComponent(props.page.returnTo)}&add=1`}
            >
              <T>Add account</T>
            </Button>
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
                <Button
                  variant="outline"
                  class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
                  type="submit"
                >
                  <T>Sign out of this account</T>
                </Button>
              </form>
            </Show>
          </div>
        </details>
      </section>
    </Show>
  )
}
