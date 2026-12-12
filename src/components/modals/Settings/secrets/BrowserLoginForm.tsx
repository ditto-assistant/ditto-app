import { cn } from "@/lib/utils"
import { queryData } from "@/lib/queryData"
import { createSignal, createUniqueId, Show } from "solid-js"
import { Button } from "@/components/ui/button"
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

/**
 * The "Add a login" form: a website, a username, a password, the vault
 * passphrase. Rendered inside SaveBrowserLoginDialog (Settings → Secrets, the
 * browser_login card) and inline in the chat login card (FB-128). Mount it
 * with `<Show>` so every opening starts from the initial values.
 *
 * Everything the vault needs beyond that is derived: the hostnames come from
 * the Website, and the vault name from the host (with a suffix when the person
 * already has a login for that site, so a second account never overwrites the
 * first). The optional Name is a label for the person, stored as the login's
 * description.
 *
 * The values typed here go to PUT /api/v5/secrets/logins and nowhere else:
 * not to the chat, the agent or a log. Errors are shown inline, not toasted:
 * a toast lands in the notification drawer a modal makes unreachable
 * (DITTO-2321).
 */
export default function BrowserLoginForm(props: {
  /** Prefilled Website, e.g. the host the agent's browser is on. */
  initialSite?: string
  /**
   * Show the Website as fixed text instead of a field. The chat login card
   * is bound to one site, so the person cannot retarget it there.
   */
  lockSite?: boolean
  /** Vault name override. Normally derived from the site. */
  initialName?: string
  /** Prefilled Name (the label), e.g. the service the agent named. */
  initialLabel?: string
  /** Open "More options" with the two-factor setup key field showing. */
  showTotp?: boolean
  /**
   * Vault names already taken that the logins list may not show yet, such as
   * logins this same card saved moments ago while the list refetches.
   */
  reservedNames?: readonly string[]
  /** Called with the vault name the login was saved under. */
  onSaved?: (name: string) => void
  /** Shows a Cancel button. */
  onCancel?: () => void
  /** Focus the first empty field when mounted. */
  autofocus?: boolean
  class?: string
}) {
  const t = useT()
  const putLogin = usePutBrowserLogin()
  const loginsQuery = useBrowserLogins()
  const id = createUniqueId()
  const [site, setSite] = createSignal(props.initialSite ?? "")
  const [username, setUsername] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [showPassword, setShowPassword] = createSignal(false)
  const [label, setLabel] = createSignal(props.initialLabel ?? "")
  const [moreOpen, setMoreOpen] = createSignal(props.showTotp ?? false)
  const [extraSites, setExtraSites] = createSignal("")
  const [totpSeed, setTotpSeed] = createSignal("")
  const [passphrase, setPassphrase] = createSignal("")
  const [showPassphrase, setShowPassphrase] = createSignal(false)
  const [problem, setProblem] = createSignal("")
  const [siteTouched, setSiteTouched] = createSignal(false)

  const host = () => siteHost(site())
  const domains = () => loginDomains(site(), parseList(extraSites()))
  const siteInvalid = () => siteTouched() && !!site().trim() && !host()

  // undefined until the logins list has loaded: a name derived without it
  // could be one already saved, and saving under it overwrites that login.
  const takenNames = (): string[] | undefined => {
    const logins = queryData(loginsQuery)?.logins
    if (!logins) return undefined
    return [
      ...logins.map((login) => login.name),
      ...(props.reservedNames ?? []),
    ]
  }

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
    const taken = takenNames()
    if (!props.initialName && !taken) {
      setProblem(
        t(msg("Couldn't check your saved logins yet. Try again in a moment."))
      )
      return
    }
    const name =
      props.initialName ||
      uniqueLoginName(loginNameForHost(host()), taken ?? [])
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
        setUsername("")
        setPassword("")
        setTotpSeed("")
        setPassphrase("")
        props.onSaved?.(name)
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
    <form
      onSubmit={submit}
      class={cn("space-y-4", props.class)}
      data-testid="add-login-form"
      novalidate
    >
      <Show
        when={!props.lockSite}
        fallback={
          <div class="space-y-1">
            <p class="text-sm font-medium">
              <T>Website</T>
            </p>
            <p
              class="font-mono text-sm break-all"
              data-testid="add-login-locked-site"
            >
              {host()}
            </p>
            <p class="text-xs text-muted-foreground">
              {t(msg("Only used on {{sites}}"), {
                sites: domains().join(", "),
              })}
            </p>
          </div>
        }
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
            autofocus={props.autofocus}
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
      </Show>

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
          autofocus={props.autofocus && props.lockSite}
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
              <p id={`${id}-extra-hint`} class="text-xs text-muted-foreground">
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
              <p id={`${id}-totp-hint`} class="text-xs text-muted-foreground">
                <T>
                  The key the site shows when you set up an authenticator app,
                  not a 6-digit code. Without it, Ditto stops and asks you for
                  the code.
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
        <p id={`${id}-passphrase-hint`} class="text-xs text-muted-foreground">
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

      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Show when={props.onCancel}>
          {(cancel) => (
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              onClick={() => cancel()()}
              disabled={putLogin.isPending}
            >
              <T>Cancel</T>
            </Button>
          )}
        </Show>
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
      </div>
    </form>
  )
}
