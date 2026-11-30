import { cn } from "@/lib/utils"
import { queryData } from "@/lib/queryData"
import { createSignal, createUniqueId, Show } from "solid-js"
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
import { PasswordInput } from "@/components/ui/password-input"
import { useBrowserLogins, usePutBrowserLogin } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { toUserFacingError } from "@/lib/errors"
import {
  loginDomains,
  loginNameForHost,
  siteHost,
  uniqueLoginName,
} from "./loginSite"
import { parseList } from "./secretsFormat"

export { loginNameForHost } from "./loginSite"

/**
 * "Add a login": a website, a username, a password. Shared by Settings →
 * Secrets and the chat card the agent shows when a site has no saved login
 * (DITTO-3080). Mount it with `<Show when={open}>` so every opening starts from
 * the initial values.
 *
 * Everything the vault needs beyond that is derived: the hostnames come from
 * whatever was pasted into Website, and the vault name from the host (with a
 * suffix when the person already has a login for that site, so a second
 * account never overwrites the first). The optional Name is a label for the
 * person, stored as the login's description.
 *
 * Errors are shown inline, not toasted: a toast lands in the notification
 * drawer this modal makes unreachable (DITTO-2321).
 */
export default function SaveBrowserLoginDialog(props: {
  open: boolean
  onClose: () => void
  onSaved?: () => void
  /** Prefilled Website, e.g. the host the agent's browser is on. */
  initialDomains?: string
  /** Vault name override. Normally derived from the site. */
  initialName?: string
}) {
  const t = useT()
  const putLogin = usePutBrowserLogin()
  const loginsQuery = useBrowserLogins()
  const id = createUniqueId()
  const [site, setSite] = createSignal(props.initialDomains ?? "")
  const [username, setUsername] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [showPassword, setShowPassword] = createSignal(false)
  const [label, setLabel] = createSignal("")
  const [moreOpen, setMoreOpen] = createSignal(false)
  const [extraSites, setExtraSites] = createSignal("")
  const [totpSeed, setTotpSeed] = createSignal("")
  const [passphrase, setPassphrase] = createSignal("")
  const [showPassphrase, setShowPassphrase] = createSignal(false)
  const [problem, setProblem] = createSignal("")
  const [siteTouched, setSiteTouched] = createSignal(false)

  const host = () => siteHost(site())
  const domains = () => loginDomains(site(), parseList(extraSites()))
  const siteInvalid = () => siteTouched() && !!site().trim() && !host()

  const takenNames = () =>
    (queryData(loginsQuery)?.logins ?? []).map((login) => login.name)

  const submit = (e: Event) => {
    e.preventDefault()
    setProblem("")
    setSiteTouched(true)
    if (!host()) {
      setProblem(t(msg("Enter the website, like github.com.")))
      return
    }
    if (!username() || !password()) {
      setProblem(t(msg("Enter the username and password for this site.")))
      return
    }
    if (!passphrase()) {
      setProblem(t(msg("Enter your vault passphrase to save it.")))
      return
    }
    const name =
      props.initialName ||
      uniqueLoginName(loginNameForHost(host()), takenNames())
    track("secrets", { action: "create_browser_login" })
    void putLogin
      .mutate({
        passphrase: passphrase(),
        name,
        username: username(),
        password: password(),
        totpSeed: totpSeed().replace(/\s+/g, "") || undefined,
        domains: domains(),
        description: label().trim() || undefined,
      })
      .then(() => {
        setPassword("")
        setTotpSeed("")
        setPassphrase("")
        props.onClose()
        props.onSaved?.()
      })
      .catch((error: unknown) => {
        const failure = toUserFacingError(error, t, {
          operation: t(msg("Couldn't save the login")),
        })
        // The request carried a password, so log only the reference.
        console.warn("[login save]", failure.referenceId ?? "", failure.status)
        setPassphrase("")
        setProblem(`${failure.title}. ${failure.message}`)
      })
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a login</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Ditto types it in for you, only on this site. The password never
              reaches the AI.
            </T>
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          class="space-y-4"
          data-testid="add-login-form"
          novalidate
        >
          <div class="space-y-2">
            <label for={`${id}-site`} class="text-sm font-medium">
              <T>Website</T>
            </label>
            <Input
              id={`${id}-site`}
              class="h-11"
              inputmode="url"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              placeholder="github.com"
              value={site()}
              onInput={(e) => setSite(e.currentTarget.value)}
              onBlur={() => setSiteTouched(true)}
              aria-invalid={siteInvalid() ? "true" : undefined}
              aria-describedby={`${id}-site-hint`}
              autofocus
              required
            />
            <p
              id={`${id}-site-hint`}
              class={cn(
                "text-xs text-muted-foreground",
                siteInvalid() && "text-destructive"
              )}
            >
              <Show
                when={host()}
                fallback={
                  <Show
                    when={siteInvalid()}
                    fallback={<T>Paste the address of the sign-in page.</T>}
                  >
                    <T>That doesn't look like a website address.</T>
                  </Show>
                }
              >
                {t(msg("Only used on {{sites}}"), {
                  sites: domains().join(", "),
                })}
              </Show>
            </p>
          </div>

          <div class="space-y-2">
            <label for={`${id}-username`} class="text-sm font-medium">
              <T>Username or email</T>
            </label>
            <Input
              id={`${id}-username`}
              class="h-11"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              value={username()}
              onInput={(e) => setUsername(e.currentTarget.value)}
              required
            />
          </div>

          <PasswordInput
            id={`${id}-password`}
            label={t(msg("Password"))}
            placeholder=""
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
            showPassword={showPassword()}
            togglePasswordVisibility={() => setShowPassword((v) => !v)}
            autoComplete="off"
            required
          />

          <div class="space-y-2">
            <label for={`${id}-label`} class="text-sm font-medium">
              <T>Name</T>{" "}
              <span class="font-normal text-muted-foreground">
                <T>(optional)</T>
              </span>
            </label>
            <Input
              id={`${id}-label`}
              class="h-11"
              placeholder={t(msg("e.g. Work account"))}
              value={label()}
              onInput={(e) => setLabel(e.currentTarget.value)}
            />
          </div>

          <div>
            <button
              type="button"
              class="-mx-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={moreOpen() ? "true" : "false"}
              aria-controls={`${id}-more`}
              onClick={() => setMoreOpen((v) => !v)}
            >
              <span
                aria-hidden="true"
                class={cn(
                  "inline-block transition-transform duration-150",
                  moreOpen() && "rotate-90"
                )}
              >
                ›
              </span>
              <T>More options</T>
            </button>
            <Show when={moreOpen()}>
              <div id={`${id}-more`} class="mt-2 space-y-4">
                <div class="space-y-2">
                  <label for={`${id}-extra`} class="text-sm font-medium">
                    <T>Also use on</T>
                  </label>
                  <Input
                    id={`${id}-extra`}
                    class="h-11"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    placeholder="accounts.example.com"
                    value={extraSites()}
                    onInput={(e) => setExtraSites(e.currentTarget.value)}
                    aria-describedby={`${id}-extra-hint`}
                  />
                  <p
                    id={`${id}-extra-hint`}
                    class="text-xs text-muted-foreground"
                  >
                    <T>
                      For sites that sign you in somewhere else. Separate with
                      commas.
                    </T>
                  </p>
                </div>
                <div class="space-y-2">
                  <label for={`${id}-totp`} class="text-sm font-medium">
                    <T>Two-factor setup key</T>
                  </label>
                  <Input
                    id={`${id}-totp`}
                    class="h-11 font-mono"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    value={totpSeed()}
                    onInput={(e) => setTotpSeed(e.currentTarget.value)}
                    aria-describedby={`${id}-totp-hint`}
                  />
                  <p
                    id={`${id}-totp-hint`}
                    class="text-xs text-muted-foreground"
                  >
                    <T>
                      The key the site shows when you set up an authenticator
                      app, not a 6-digit code. Without it, Ditto stops and asks
                      you for the code.
                    </T>
                  </p>
                </div>
              </div>
            </Show>
          </div>

          <div class="space-y-1.5 border-t pt-4">
            <PasswordInput
              id={`${id}-passphrase`}
              label={t(msg("Vault passphrase"))}
              placeholder=""
              value={passphrase()}
              onInput={(e) => setPassphrase(e.currentTarget.value)}
              showPassword={showPassphrase()}
              togglePasswordVisibility={() => setShowPassphrase((v) => !v)}
              autoComplete="current-password"
              describedBy={`${id}-passphrase-hint`}
              required
            />
            <p
              id={`${id}-passphrase-hint`}
              class="text-xs text-muted-foreground"
            >
              <T>The one you chose when you set up your vault.</T>
            </p>
          </div>

          <Show when={problem()}>
            {(message) => (
              <p
                role="alert"
                class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                data-testid="add-login-error"
              >
                {message()}
              </p>
            )}
          </Show>

          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              onClick={() => props.onClose()}
              disabled={putLogin.isPending}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              class="min-h-11"
              disabled={putLogin.isPending}
              aria-busy={putLogin.isPending ? "true" : "false"}
            >
              <Show when={putLogin.isPending} fallback={<T>Save login</T>}>
                <T>Saving…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
