import { requestSettings } from "@/hooks/useHomeScreen"
import { queryData } from "@/lib/queryData"
import { createSignal, For, Match, Show, Switch } from "solid-js"
import type { BrowserLogin } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { KeyRound, Plus, Trash2 } from "@/components/shell/AppIcons"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { useBrowserLogins } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { loginSiteLabel } from "./loginSite"
import SaveBrowserLoginDialog from "./SaveBrowserLoginDialog"

/**
 * Website logins: the first thing on Settings → Secrets.
 *
 * The credential never reaches the agent. It asks what login exists for a page,
 * gets back the redacted descriptor shown in this list, and asks the runner to
 * fill it; the password crosses into the page at the DOM boundary and the
 * agent's screenshot shows a masked field. That is why this list has no reveal
 * action and never will.
 */
export default function BrowserLoginsSection(props: {
  /** Set when the vault is sealed: logins only work while you are present. */
  sealed?: boolean
  walletOnly?: boolean
  onSetPassphrase?: () => void
  onDelete: (login: BrowserLogin) => void
}) {
  const t = useT()
  const loginsQuery = useBrowserLogins()
  const [showForm, setShowForm] = createSignal(false)

  const logins = () =>
    [...(queryData(loginsQuery)?.logins ?? [])].sort((a, b) =>
      loginSiteLabel(a.domains).localeCompare(loginSiteLabel(b.domains))
    )

  const openForm = () => setShowForm(true)

  return (
    <>
      <SettingsGroup
        title={<T>Website logins</T>}
        description={
          <Show
            when={props.sealed}
            fallback={
              <T>
                Save passwords and verification codes here. Approve a website
                login in chat to let that agent use it on the requested site.
              </T>
            }
          >
            <T>
              Your vault is sealed: Ditto can sign in only while you are here to
              unlock it, never in scheduled runs.
            </T>
          </Show>
        }
        action={
          <Show when={logins().length > 0}>
            <Show
              when={!props.walletOnly}
              fallback={
                <Show when={props.onSetPassphrase}>
                  {(onSet) => (
                    <Button
                      variant="outline"
                      class="min-h-11"
                      onClick={() => onSet()()}
                    >
                      <T>Set a passphrase</T>
                    </Button>
                  )}
                </Show>
              }
            >
              <Button class="min-h-11" onClick={openForm}>
                <Plus class="h-4 w-4" aria-hidden="true" />
                <T>Add a login</T>
              </Button>
            </Show>
          </Show>
        }
      >
        <Switch>
          <Match when={loginsQuery.isError && logins().length === 0}>
            <ErrorState
              title={t(msg("Couldn't load your logins"))}
              message={t(msg("Check your connection and try again."))}
              onRetry={() => loginsQuery.refetch()}
            />
          </Match>
          <Match when={loginsQuery.isPending}>
            <div class="space-y-2 p-3" aria-busy="true">
              <Skeleton class="h-11 w-full" />
              <Skeleton class="h-11 w-full" />
            </div>
          </Match>
          <Match when={logins().length === 0}>
            <SettingsEmpty
              icon={<KeyRound class="h-5 w-5" />}
              title={<T>No logins yet</T>}
              description={
                <Show
                  when={!props.walletOnly}
                  fallback={
                    <T>
                      Saving website logins requires a vault passphrase for now.
                      Set a passphrase with your recovery kit to save logins.
                    </T>
                  }
                >
                  <T>
                    Save a site's username and password, and Ditto can sign in
                    there when it uses a browser for you.
                  </T>
                </Show>
              }
              action={
                <Show
                  when={!props.walletOnly}
                  fallback={
                    <Show when={props.onSetPassphrase}>
                      {(onSet) => (
                        <Button
                          variant="outline"
                          class="min-h-11"
                          onClick={() => onSet()()}
                        >
                          <T>Set a passphrase</T>
                        </Button>
                      )}
                    </Show>
                  }
                >
                  <Button class="min-h-11" onClick={openForm}>
                    <Plus class="h-4 w-4" aria-hidden="true" />
                    <T>Add a login</T>
                  </Button>
                </Show>
              }
            />
          </Match>
          <Match when={true}>
            <Show when={props.walletOnly}>
              <p class="px-4 pb-2 text-xs text-muted-foreground">
                <T>
                  Saving new website logins requires a vault passphrase for now.
                  Set a passphrase with your recovery kit to add more.
                </T>
              </p>
            </Show>
            <ul class="settings-composed-body" data-testid="browser-logins">
              <For each={logins()} keyed={(login) => login.name}>
                {(login) => {
                  const site = () => loginSiteLabel(login().domains)
                  return (
                    // Compact action: the remove button stays on the row's
                    // trailing edge at phone width instead of wrapping below.
                    <li class="settings-row settings-row-compact-action !flex-nowrap !items-center">
                      <span class="settings-row-copy min-w-0 flex-1">
                        <span class="settings-row-title flex flex-wrap items-center gap-2">
                          <span class="[overflow-wrap:anywhere]">{site()}</span>
                          <Show when={login().hasTotp}>
                            <Badge variant="outline">
                              <T>2FA</T>
                            </Badge>
                          </Show>
                        </span>
                        <span class="settings-row-description [overflow-wrap:anywhere]">
                          <Show when={login().description}>
                            {(label) => <span>{label()} · </span>}
                          </Show>
                          {login().usernameHint}
                        </span>
                      </span>
                      <span class="settings-row-action !ml-auto !w-auto">
                        <Button
                          variant="ghost"
                          size="icon"
                          class="size-11 text-muted-foreground hover:text-destructive"
                          aria-label={t(msg("Remove login for {{site}}"), {
                            site: site(),
                          })}
                          onClick={() =>
                            props.onDelete({
                              ...login(),
                              domains: [...login().domains],
                            })
                          }
                        >
                          <Trash2 class="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </span>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Match>
        </Switch>
      </SettingsGroup>

      <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p class="max-w-prose text-muted-foreground">
          <T>
            For websites that support hardware security keys, connect your key
            through Ditto Desktop. You approve each use. The key stays on your
            device.
          </T>
        </p>
        <Button
          variant="outline"
          onClick={() => requestSettings("security-keys")}
        >
          <T>Manage security keys</T>
        </Button>
      </div>
      <Show when={showForm() && !props.walletOnly}>
        <SaveBrowserLoginDialog open onClose={() => setShowForm(false)} />
      </Show>
    </>
  )
}
