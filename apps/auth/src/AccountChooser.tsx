import { For, Show } from "solid-js"
import { ChevronDown } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import type { AuthPageData } from "./contracts"

export default function AccountChooser(props: { page: AuthPageData }) {
  const t = useT()
  const session = () => props.page.session
  const activeAccount = () =>
    session()?.accounts.find((entry) => entry.userID === session()?.userID)
  const activeLabel = () =>
    session()?.email || activeAccount()?.displayName || t(msg("Wallet account"))
  return (
    <Show when={session()?.accounts.length}>
      <section
        class="auth-tile mt-5 px-4 pt-4 pb-1.5 has-[details[open]]:pb-4"
        aria-labelledby="auth-account-heading"
      >
        <p
          id="auth-account-heading"
          class="text-xs font-semibold text-muted-foreground"
        >
          <T>Connecting as</T>
        </p>
        <Show when={session()?.userID}>
          <p class="mt-1 truncate font-medium">{activeLabel()}</p>
        </Show>
        <details class="group mt-2">
          <summary class="flex w-fit list-none items-center gap-1 text-sm underline [&::-webkit-details-marker]:hidden">
            <T>Switch account</T>
            <ChevronDown
              class="size-4 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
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
                  <Show when={props.page.appReturn}>
                    {(appReturn) => (
                      <input
                        type="hidden"
                        name="appReturn"
                        value={appReturn()}
                      />
                    )}
                  </Show>
                  <input type="hidden" name="userID" value={account.userID} />
                  <Button
                    variant="outline"
                    class="h-11 w-full justify-start rounded-md border-border bg-input font-medium shadow-none"
                    type="submit"
                  >
                    {account.email ||
                      account.displayName ||
                      t(msg("Wallet account"))}
                  </Button>
                </form>
              )}
            </For>
            <Button
              as="a"
              variant="outline"
              class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
              href={
                props.page.appReturn
                  ? `/login?appReturn=${encodeURIComponent(props.page.appReturn)}&add=1`
                  : `/login?redirect=${encodeURIComponent(props.page.returnTo)}&add=1`
              }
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
                <Show when={props.page.appReturn}>
                  {(appReturn) => (
                    <input type="hidden" name="appReturn" value={appReturn()} />
                  )}
                </Show>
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
