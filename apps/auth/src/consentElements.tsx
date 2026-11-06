import { For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import type { AuthPageData } from "./contracts"

export const consentSelectClass =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

export function ConsentRequestFields(props: { page: AuthPageData }) {
  return (
    <>
      <input type="hidden" name="csrfToken" value={props.page.csrfToken} />
      <input type="hidden" name="returnTo" value={props.page.returnTo} />
      <input
        type="hidden"
        name="actingUserID"
        value={props.page.session?.userID ?? ""}
      />
    </>
  )
}

export function ConsentPublicError(props: { page: AuthPageData }) {
  return (
    <Show when={props.page.error}>
      {(error) => (
        <div
          role="alert"
          class="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
        >
          <p>{error().message}</p>
          <Show when={error().referenceId}>
            {(reference) => (
              <p class="break-all text-xs text-muted-foreground">
                <T>Reference</T> {reference()}
              </p>
            )}
          </Show>
        </div>
      )}
    </Show>
  )
}

export function ConsentAccountLinks(props: {
  page: AuthPageData
  disabled?: boolean
  maxAccounts: number
}) {
  const t = useT()
  const accounts = () =>
    (props.page.session?.accounts ?? []).filter(
      (account) => account.userID !== props.page.session?.userID
    )
  return (
    <Show when={accounts().length > 0}>
      <fieldset
        disabled={props.disabled}
        class="space-y-2 rounded-lg border border-border p-3"
        data-testid="oauth-link-accounts"
      >
        <legend class="px-1 text-sm font-medium">
          <T>Also connect</T>
        </legend>
        <p class="text-xs text-muted-foreground">
          {t(
            msg(
              "Choose up to {{count}} other accounts signed in on this browser."
            ),
            { count: props.maxAccounts }
          )}
        </p>
        <For each={accounts()}>
          {(account) => (
            <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-accent">
              <input
                type="checkbox"
                name="link_account"
                value={account.userID}
                class="h-4 w-4 shrink-0 accent-primary"
              />
              <span class="min-w-0">
                <span class="block break-words text-sm font-medium">
                  {account.displayName ||
                    account.email ||
                    t(msg("Ditto account"))}
                </span>
                <Show when={account.displayName && account.email}>
                  <span class="block break-words text-xs text-muted-foreground">
                    {account.email}
                  </span>
                </Show>
              </span>
            </label>
          )}
        </For>
        <p class="text-xs text-muted-foreground">
          <T>
            The selected accounts receive the same permissions. Each account
            approves using its own sign-in on this browser.
          </T>
        </p>
      </fieldset>
    </Show>
  )
}
