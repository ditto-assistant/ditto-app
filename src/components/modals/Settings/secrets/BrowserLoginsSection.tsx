import { createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
} from "@/components/v2/V2SettingsPrimitives"
import { useBrowserLogins, usePutBrowserLogin } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { parseList } from "./secretsFormat"
import ForgotPassphraseLink from "./ForgotPassphraseLink"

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
export default function BrowserLoginsSection() {
  const t = useT()
  const loginsQuery = useBrowserLogins()
  const putLogin = usePutBrowserLogin()
  const [showForm, setShowForm] = createSignal(false)

  const [name, setName] = createSignal("")
  const [username, setUsername] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [totpSeed, setTotpSeed] = createSignal("")
  const [domains, setDomains] = createSignal("")
  const [passphrase, setPassphrase] = createSignal("")

  const logins = () => {
    if (loginsQuery.isPending || !loginsQuery.isSuccess) return []
    return loginsQuery.data?.logins ?? []
  }

  const openForm = () => {
    setName("")
    setUsername("")
    setPassword("")
    setTotpSeed("")
    setDomains("")
    setPassphrase("")
    setShowForm(true)
  }

  const submit = (e: Event) => {
    e.preventDefault()
    if (!name().trim() || !username() || !password()) {
      toast.error(t(msg("Fill in the name, username, and password")))
      return
    }
    const domainList = parseList(domains())
    if (domainList.length === 0) {
      toast.error(t(msg("Name at least one site this login may be used on")))
      return
    }
    if (!passphrase()) {
      toast.error(t(msg("Enter your vault passphrase")))
      return
    }
    track("secrets", { action: "create_browser_login" })
    putLogin.mutate(
      {
        passphrase: passphrase(),
        name: name().trim(),
        username: username(),
        password: password(),
        totpSeed: totpSeed() || undefined,
        domains: domainList,
      },
      {
        onSuccess: () => {
          setPassword("")
          setTotpSeed("")
          setPassphrase("")
          setShowForm(false)
        },
      }
    )
  }

  return (
    <>
      <V2SettingsGroup
        title={<T>Website logins</T>}
        description={
          <T>
            Sign-ins Ditto can use in a browser. It types them into the page
            without showing them to itself.
          </T>
        }
        action={
          <Button variant="outline" size="sm" onClick={openForm}>
            <T>Add a login</T>
          </Button>
        }
      >
        <Show
          when={logins().length > 0}
          fallback={
            <V2SettingsEmpty
              title={<T>No website logins</T>}
              description={
                <T>
                  Add one so Ditto can sign in to a site on your behalf while
                  you watch.
                </T>
              }
            />
          }
        >
          <ul class="v2-settings-composed-body">
            <For each={logins()}>
              {(login) => (
                <li class="v2-settings-row">
                  <span class="v2-settings-row-copy min-w-0">
                    <span class="v2-settings-row-title flex flex-wrap items-center gap-2">
                      <span class="font-mono">{login.name}</span>
                      <Show when={login.hasTotp}>
                        <Badge variant="outline">
                          <T>2FA</T>
                        </Badge>
                      </Show>
                    </span>
                    <span class="v2-settings-row-description">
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
      </V2SettingsGroup>

      <Dialog open={showForm()} onOpenChange={(o) => !o && setShowForm(false)}>
        <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>Add a website login</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Ditto fills these into the page itself. The password never
                reaches the model or the transcript.
              </T>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} class="space-y-4">
            <div class="space-y-1.5">
              <label for="login-name" class="text-sm font-medium">
                <T>Name</T>
              </label>
              <Input
                id="login-name"
                placeholder="GITHUB_LOGIN"
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
                required
              />
            </div>
            <div class="space-y-1.5">
              <label for="login-domains" class="text-sm font-medium">
                <T>Sites Ditto may use it on</T>
              </label>
              <Input
                id="login-domains"
                placeholder="github.com, *.github.com"
                value={domains()}
                onInput={(e) => setDomains(e.currentTarget.value)}
                required
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Required. Ditto refuses to type this login into any other
                  site, which is what stops a lookalike page collecting it.
                </T>
              </p>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label for="login-username" class="text-sm font-medium">
                  <T>Username</T>
                </label>
                <Input
                  id="login-username"
                  autocomplete="off"
                  value={username()}
                  onInput={(e) => setUsername(e.currentTarget.value)}
                  required
                />
              </div>
              <div class="space-y-1.5">
                <label for="login-password" class="text-sm font-medium">
                  <T>Password</T>
                </label>
                <Input
                  id="login-password"
                  type="password"
                  autocomplete="off"
                  value={password()}
                  onInput={(e) => setPassword(e.currentTarget.value)}
                  required
                />
              </div>
            </div>
            <div class="space-y-1.5">
              <label for="login-totp" class="text-sm font-medium">
                <T>Two-factor secret</T>
              </label>
              <Input
                id="login-totp"
                class="font-mono"
                placeholder={t(
                  msg("Optional. The base32 setup key, not a code.")
                )}
                value={totpSeed()}
                onInput={(e) => setTotpSeed(e.currentTarget.value)}
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Add this and Ditto can finish a two-factor sign-in on its own.
                  Leave it out and it will stop and wait for you.
                </T>
              </p>
            </div>
            <div class="space-y-1.5">
              <label for="login-passphrase" class="text-sm font-medium">
                <T>Vault passphrase</T>
              </label>
              <Input
                id="login-passphrase"
                type="password"
                autocomplete="current-password"
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
                required
              />
              <ForgotPassphraseLink context="browser_login" />
            </div>
            <DialogFooter class="gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowForm(false)}
                disabled={putLogin.isPending}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" disabled={putLogin.isPending}>
                <Show when={putLogin.isPending} fallback={<T>Save login</T>}>
                  <T>Saving…</T>
                </Show>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
