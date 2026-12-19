import { Check, KeyRound, Loader2, LockOpen } from "lucide-solid"
import { Component, createSignal, createUniqueId, Show } from "solid-js"
import { z } from "zod"
import {
  listBrowserLoginsForPage,
  unlockSecrets,
  type WalletUnlockProof,
} from "@/api/secrets"
import { BrowserSessionSchema } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import SaveBrowserLoginDialog, {
  loginNameForHost,
} from "@/components/modals/Settings/secrets/SaveBrowserLoginDialog"
import WalletUnlockPrompt from "@/components/modals/Settings/secrets/WalletUnlockPrompt"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useInvalidateSecrets,
  useSecretGrants,
  useSecretsKeyring,
} from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { BrowserSessionCard } from "./BrowserSessionCard"
import { useCardOutcome } from "./cardOutcome"

/**
 * The result of the agent's `browser_login` tool (DITTO-3080): the agent tried
 * to sign in on the page its persistent browser is showing with a login saved
 * in the user's vault. The card never holds a credential. It unlocks a saved
 * login for this chat, or offers to save one for the site, and always keeps
 * the live view one tap away so the user can sign in themselves.
 */
export const BrowserLoginResultSchema = z.object({
  kind: z.enum(["browser_login", "browser_login_unlock"]),
  status: z.string(),
  host: z.string().optional(),
  login: z.string().optional(),
  scope: z.string().optional(),
  sessionKind: z.string().optional(),
  sessionId: z.string().optional(),
  filledFields: z.array(z.string()).optional(),
  message: z.string().optional(),
  url: z.string().optional(),
  page: z.object({ url: z.string() }).optional(),
  logins: z
    .array(z.object({ name: z.string(), usernameHint: z.string().optional() }))
    .optional(),
})
export type BrowserLoginResult = z.infer<typeof BrowserLoginResultSchema>

export function parseBrowserLoginResult(
  value: unknown
): BrowserLoginResult | null {
  const result = BrowserLoginResultSchema.safeParse(value)
  return result.success ? result.data : null
}

/** Whether a raw tool output is a saved-login card, live view or not. */
export function isBrowserLoginOutput(output: unknown): boolean {
  if (typeof output !== "string") return !!parseBrowserLoginResult(output)
  if (!output.includes("browser_login")) return false
  try {
    return !!parseBrowserLoginResult(JSON.parse(output))
  } catch {
    return false
  }
}

export const BrowserLoginCard: Component<{
  result: BrowserLoginResult
  raw: unknown
}> = (props) => {
  const session = () => {
    const parsed = BrowserSessionSchema.safeParse(props.raw)
    return parsed.success && parsed.data.viewUrl ? parsed.data : null
  }
  return (
    <div class="my-2 space-y-2" data-testid="browser-login-card">
      <Show when={props.result.status === "unlock_required"}>
        <Show
          when={
            props.result.sessionId &&
            props.result.login &&
            (props.result.page?.url || props.result.url)
          }
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>
                Saved login details are unavailable. Ask Ditto to try again.
              </T>
            </p>
          }
        >
          <UnlockLoginPanel result={props.result} />
        </Show>
      </Show>
      <Show
        when={
          props.result.status === "no_saved_login" ||
          (props.result.status === "unavailable" && session())
        }
      >
        <NoSavedLoginPanel host={props.result.host ?? ""} />
      </Show>
      {/* A temporary chat has no live view to point at. */}
      <Show when={props.result.status === "unavailable" && !session()}>
        <p class="text-sm text-muted-foreground">
          <T>
            Saved logins can't be used in this chat. Ask Ditto in a regular
            chat.
          </T>
        </p>
      </Show>
      <Show when={props.result.status === "filled"}>
        <p class="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Check size={14} aria-hidden="true" />
          <span>
            <T>Signed in with your saved login</T>{" "}
            <span class="font-mono">{props.result.login}</span>
          </span>
        </p>
      </Show>
      <Show when={session()} keyed>
        {(live) => <BrowserSessionCard session={live} />}
      </Show>
    </div>
  )
}

const UnlockLoginPanel: Component<{ result: BrowserLoginResult }> = (props) => {
  const t = useT()
  const inputId = createUniqueId()
  const invalidate = useInvalidateSecrets()
  const keyring = useSecretsKeyring()
  const grants = useSecretGrants()
  const reportOutcome = useCardOutcome()
  const [passphrase, setPassphrase] = createSignal("")
  const [state, setState] = createSignal<"idle" | "running" | "done">("idle")

  const vaultWallet = () => queryData(keyring)?.wallet ?? null
  const walletOnly = () =>
    Boolean(vaultWallet()) && queryData(keyring)?.hasPassphrase === false

  const siteGrant = () => props.result.sessionKind === "browser_site"
  const sessionKind = () => props.result.sessionKind ?? "chat_thread"
  // A card remounted after a successful unlock reads the grant, not a local
  // latch, so the user is not asked for the passphrase a second time.
  const alreadyUnlocked = () =>
    (queryData(grants)?.grants ?? []).some(
      (grant) =>
        grant.sessionKind === sessionKind() &&
        grant.sessionId === props.result.sessionId &&
        (grant.scope ?? "") === (props.result.scope ?? "") &&
        (grant.names.length === 0 ||
          grant.names.includes(props.result.login ?? "")) &&
        // A sealed grant dies with the backend process, so a cached one cannot
        // prove the chat is still unlocked.
        !grant.sealed &&
        Date.parse(grant.expiresAt) > Date.now()
    )
  const unlocked = () => state() === "done" || alreadyUnlocked()

  const performUnlock = async (auth: {
    passphrase?: string
    walletProof?: WalletUnlockProof
  }) => {
    const login = props.result.login
    const sessionId = props.result.sessionId
    const pageUrl = props.result.page?.url || props.result.url
    if (
      (!auth.passphrase && !auth.walletProof) ||
      !login ||
      !sessionId ||
      !pageUrl
    )
      return
    setState("running")
    // Defense in depth: the card only unlocks a login the vault itself says
    // may be used on the page the browser is showing. The backend already
    // chose it that way; a result that names any other login fails closed.
    let lookup = pageUrl
    if (siteGrant()) {
      const url = URL.canParse(pageUrl) ? new URL(pageUrl) : undefined
      const host = url?.hostname.replace(/\.$/, "")
      if (
        !url ||
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        !host ||
        host !== props.result.host ||
        !sessionId.startsWith(host + "|") ||
        !/^[0-9a-f]{64}$/.test(sessionId.slice(host.length + 1))
      ) {
        setState("idle")
        setPassphrase("")
        notifyError(new Error("Invalid browser site grant"), t, {
          operation: t(
            msg(
              "This request doesn't match the website. Ask Ditto to try again."
            )
          ),
          where: "browser login card",
        })
        return
      }
      lookup = url.origin
    }
    const offered = await listBrowserLoginsForPage(lookup)
    const match = offered.ok?.logins.find(
      (candidate) =>
        candidate.name === login &&
        (candidate.scope ?? "") === (props.result.scope ?? "")
    )
    if (!match) {
      setState("idle")
      setPassphrase("")
      notifyError(
        offered.err ??
          new Error("browser_login named a login not saved for this page"),
        t,
        {
          operation: offered.err
            ? t(msg("Couldn't check saved logins for this site"))
            : t(msg("That saved login isn't for this site")),
          where: "browser login card",
        }
      )
      return
    }
    const result = await unlockSecrets({
      sessionKind: sessionKind(),
      sessionId,
      ...auth,
      ...(siteGrant() ? { ttlSeconds: 14400 } : {}),
      scope: props.result.scope || undefined,
      names: [login],
    })
    setPassphrase("")
    if (result.err) {
      setState("idle")
      notifyError(result.err, t, {
        operation: t(msg("Couldn't unlock that login")),
        where: "browser login card",
      })
      return
    }
    setState("done")
    invalidate()
    track("secrets", { action: "unlock_browser_login" })
    reportOutcome("approved", `Unlocked ${login}`)
  }

  const unlock = async (event: Event) => {
    event.preventDefault()
    await performUnlock({ passphrase: passphrase() })
  }

  return (
    <section
      class="rounded-lg border border-border bg-card/70 p-4"
      aria-label={t(msg("Unlock a saved login"))}
    >
      <div class="flex items-start gap-3">
        <KeyRound size={18} class="mt-0.5 shrink-0" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">
            <T>Use your saved login</T>{" "}
            <span class="font-mono">{props.result.login}</span> <T>on</T>{" "}
            <span class="font-mono">{props.result.host}</span>?
          </p>
          <Show when={siteGrant()}>
            <p class="mt-1 text-sm">
              <T>
                This agent can use this login on this exact site in this chat
                for up to 4 hours without asking again. Revoke access in Vault.
                Revoking won't sign you out of the website.
              </T>
            </p>
          </Show>
          <p class="mt-1 text-xs text-muted-foreground">
            <Show
              when={keyring.isSuccess}
              fallback={
                <T>
                  Unlock your vault to let Ditto type it into the page for this
                  chat. The password never reaches the model or the transcript.
                </T>
              }
            >
              <Show
                when={walletOnly()}
                fallback={
                  <T>
                    Enter your vault passphrase to let Ditto type it into the
                    page for this chat. The password never reaches the model or
                    the transcript.
                  </T>
                }
              >
                <T>
                  Sign with your TAO wallet to let Ditto type it into the page
                  for this chat. The password never reaches the model or the
                  transcript.
                </T>
              </Show>
            </Show>
          </p>
          <Show
            when={!unlocked()}
            fallback={
              <p class="mt-3 flex items-center gap-1 text-sm text-muted-foreground">
                <Check size={14} aria-hidden="true" />
                <T>Unlocked for this chat.</T>
              </p>
            }
          >
            <Show
              when={keyring.isSuccess}
              fallback={
                <Show
                  when={keyring.isError}
                  fallback={
                    <p class="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2
                        size={14}
                        class="animate-spin"
                        aria-hidden="true"
                      />
                      <T>Checking vault…</T>
                    </p>
                  }
                >
                  <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      <T>Couldn't check your vault unlock method.</T>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void keyring.refetch()}
                    >
                      <T>Retry</T>
                    </Button>
                  </div>
                </Show>
              }
            >
              <Show
                when={walletOnly() ? vaultWallet() : null}
                fallback={
                  <form
                    class="mt-3 flex flex-wrap items-center gap-2"
                    onSubmit={unlock}
                  >
                    <label for={inputId} class="sr-only">
                      <T>Vault passphrase</T>
                    </label>
                    <Input
                      id={inputId}
                      type="password"
                      autocomplete="current-password"
                      class="h-9 min-w-0 flex-1"
                      placeholder={t(msg("Vault passphrase"))}
                      value={passphrase()}
                      onInput={(e) => setPassphrase(e.currentTarget.value)}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!passphrase() || state() === "running"}
                    >
                      <Show
                        when={state() !== "running"}
                        fallback={<Loader2 size={14} class="animate-spin" />}
                      >
                        <LockOpen size={14} aria-hidden="true" /> <T>Unlock</T>
                      </Show>
                    </Button>
                  </form>
                }
              >
                {(wallet) => (
                  <div class="mt-3">
                    <WalletUnlockPrompt
                      address={wallet().address}
                      cryptoType={wallet().cryptoType}
                      mode={wallet().mode}
                      actionLabel={t(msg("Sign with TAO wallet to unlock"))}
                      pending={state() === "running"}
                      onProof={(walletProof) => performUnlock({ walletProof })}
                      testIdPrefix="browser-login-wallet"
                    />
                  </div>
                )}
              </Show>
            </Show>
          </Show>
        </div>
      </div>
    </section>
  )
}

const NoSavedLoginPanel: Component<{ host: string }> = (props) => {
  const keyring = useSecretsKeyring()
  const [open, setOpen] = createSignal(false)
  const [saved, setSaved] = createSignal(false)
  const vaultReady = () => queryData(keyring)?.configured === true
  const walletOnly = () =>
    Boolean(queryData(keyring)?.wallet) &&
    queryData(keyring)?.hasPassphrase === false

  return (
    <section class="rounded-lg border border-border bg-card/70 p-4">
      <p class="text-sm">
        <T>
          Sign in yourself in the live view below. Ditto's browser stays signed
          in, so next time it opens this site already logged in.
        </T>
      </p>
      <Show when={props.host}>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Show
            when={!saved()}
            fallback={
              <span class="flex items-center gap-1 text-sm text-muted-foreground">
                <Check size={14} aria-hidden="true" />
                <T>Login saved. Ask Ditto to sign in again.</T>
              </span>
            }
          >
            <Show
              when={vaultReady()}
              fallback={
                <Show when={keyring.isSuccess || keyring.isError}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => requestSettings("secrets")}
                  >
                    <KeyRound size={14} aria-hidden="true" />{" "}
                    <Show
                      when={keyring.isError}
                      fallback={<T>Set up your vault to save logins</T>}
                    >
                      <T>Open vault settings</T>
                    </Show>
                  </Button>
                </Show>
              }
            >
              <Show
                when={!walletOnly()}
                fallback={
                  <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      <T>
                        Saving website logins requires a vault passphrase for
                        now.
                      </T>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => requestSettings("secrets")}
                    >
                      <KeyRound size={14} aria-hidden="true" />{" "}
                      <T>Set a passphrase with your recovery kit</T>
                    </Button>
                  </div>
                }
              >
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setOpen(true)}
                >
                  <KeyRound size={14} aria-hidden="true" />{" "}
                  <T>Save a login for</T>{" "}
                  <span class="font-mono">{props.host}</span>
                </Button>
              </Show>
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={open() && !walletOnly()}>
        <SaveBrowserLoginDialog
          open
          onClose={() => setOpen(false)}
          onSaved={() => setSaved(true)}
          initialDomains={props.host}
          initialName={loginNameForHost(props.host)}
        />
      </Show>
    </section>
  )
}
