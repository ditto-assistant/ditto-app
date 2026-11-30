import { createSignal, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { useBrowserLogins } from "@/hooks/useSecrets"
import { T } from "@/i18n"
import SaveBrowserLoginDialog from "./SaveBrowserLoginDialog"

/**
 * Website logins the agent can use in a browser.
 *
 * The credential never reaches the agent. It asks what login exists for a page,
 * gets back the redacted descriptor shown in this list, and asks the runner to
 * fill it; the password crosses into the page at the DOM boundary and the
 * agent's screenshot shows a masked field. That is why this list has no reveal
 * action and never will.
 *
 * The domain list is required, and the form says why: a login with no domain
 * could be offered on any page, which is exactly how a phishing page harvests
 * one.
 */
export default function BrowserLoginsSection(props: {
  walletOnly?: boolean
  onSetPassphrase?: () => void
}) {
  const loginsQuery = useBrowserLogins()
  const [showForm, setShowForm] = createSignal(false)

  const logins = () => {
    if (loginsQuery.isPending || !loginsQuery.isSuccess) return []
    return loginsQuery.data?.logins ?? []
  }

  const openForm = () => setShowForm(true)

  return (
    <>
      <SettingsGroup
        title={<T>Website logins</T>}
        description={
          <T>
            Sign-ins Ditto can use in a browser. It types them into the page
            without showing them to itself.
          </T>
        }
        action={
          <Show
            when={!props.walletOnly}
            fallback={
              <Show when={props.onSetPassphrase}>
                {(onSet) => (
                  <Button variant="outline" size="sm" onClick={() => onSet()()}>
                    <T>Set a passphrase</T>
                  </Button>
                )}
              </Show>
            }
          >
            <Button variant="outline" size="sm" onClick={openForm}>
              <T>Add a login</T>
            </Button>
          </Show>
        }
      >
        <Show
          when={logins().length > 0}
          fallback={
            <SettingsEmpty
              title={<T>No website logins</T>}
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
                    Add one so Ditto can sign in to a site on your behalf while
                    you watch.
                  </T>
                </Show>
              }
            />
          }
        >
          <Show when={props.walletOnly}>
            <p class="px-4 pb-2 text-xs text-muted-foreground">
              <T>
                Saving new website logins requires a vault passphrase for now.
                Set a passphrase with your recovery kit to add more.
              </T>
            </p>
          </Show>
          <ul class="settings-composed-body">
            <For each={logins()}>
              {(login) => (
                <li class="settings-row">
                  <span class="settings-row-copy min-w-0">
                    <span class="settings-row-title flex flex-wrap items-center gap-2">
                      <span class="font-mono">{login.name}</span>
                      <Show when={login.hasTotp}>
                        <Badge variant="outline">
                          <T>2FA</T>
                        </Badge>
                      </Show>
                    </span>
                    <span class="settings-row-description">
                      {login.usernameHint}
                      {" · "}
                      {login.domains.join(", ")}
                    </span>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </SettingsGroup>

      <Show when={showForm()}>
        <SaveBrowserLoginDialog open onClose={() => setShowForm(false)} />
      </Show>
    </>
  )
}
