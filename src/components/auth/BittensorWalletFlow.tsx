import { Check, Copy, ExternalLink, Loader2, Wallet } from "lucide-solid"
import {
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { BittensorIdentity } from "@/api/bittensorAuth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useInjectedBittensorWallets } from "@/hooks/useBittensorSignIn"
import { msg, T, useT, Var } from "@/i18n"
import {
  approvalCode,
  type BrowserApprovalFlow,
  desktopBtcliAvailable,
  finishPastedSignatureLink,
  finishPastedSignatureSignIn,
  linkBrowserWallet,
  type PastedSignatureFlow,
  pollRedeem,
  RedeemCancelledError,
  signInWithBrowserWallet,
  startBrowserApproval,
  startPastedSignatureSignIn,
  type WalletSignInResult,
} from "@/lib/bittensorSignIn"
import {
  connectWallets,
  connectWalletSource,
  type InjectedWalletInfo,
  shortAddress,
  type WalletAccount,
  walletDisplayName,
} from "@/lib/bittensorWallet"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"

type Purpose = "sign-in" | "link"

export type BittensorWalletFlowProps = {
  purpose: Purpose
  /** Sign-in: the custom token to sign in with. */
  onSession?: (session: WalletSignInResult) => void | Promise<void>
  /** Link: the coldkey now on the account. */
  onLinked?: (identity: BittensorIdentity | undefined) => void
  onCancel?: () => void
}

type Step =
  | { kind: "start" }
  | { kind: "accounts"; accounts: WalletAccount[] }
  | { kind: "btcli"; flow: PastedSignatureFlow }
  | { kind: "browser"; flow: BrowserApprovalFlow; opened: boolean }
  | { kind: "no-btcli" }

/**
 * The steps of Sign in with Bittensor and of linking a coldkey (DITTO-2803).
 * Web and PWA sign with a browser wallet; the desktop app signs with btcli or
 * hands the request to the system browser. Mount it only where
 * `bittensorSignInSurface()` is true: never on native iOS or Android.
 */
export function BittensorWalletFlow(props: BittensorWalletFlowProps) {
  const t = useT()
  const desktop = isDesktopApp()
  const [step, setStep] = createSignal<Step>({ kind: "start" })
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<UserFacingError | null>(null)
  const [address, setAddress] = createSignal("")
  const [pasted, setPasted] = createSignal("")
  const [copied, setCopied] = createSignal(false)
  const detectedWallets = useInjectedBittensorWallets()
  const [connectingWallet, setConnectingWallet] =
    createSignal<InjectedWalletInfo | null>(null)
  // Undefined until the desktop shell answers whether btcli is installed:
  // neither the btcli path nor the no-btcli fallback is chosen before that.
  const [btcli, setBtcli] = createSignal<boolean | undefined>(
    desktop ? undefined : false
  )
  const btcliPending = () => btcli() === undefined
  let polling: AbortController | null = null

  if (desktop) void desktopBtcliAvailable().then(setBtcli)
  onCleanup(() => polling?.abort())

  const operation = () =>
    props.purpose === "link"
      ? t(msg("Couldn't link your coldkey"))
      : t(msg("Couldn't sign in with your wallet"))

  const run = async (action: () => Promise<void>) => {
    if (busy()) return
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      if (caught instanceof RedeemCancelledError) return
      const ue = toUserFacingError(caught, t, { operation: operation() })
      console.warn("[bittensor]", ue.referenceId ?? "", ue.technical)
      setError(ue)
    } finally {
      setBusy(false)
      setConnectingWallet(null)
    }
  }

  const finish = async (
    result: WalletSignInResult | BittensorIdentity | undefined
  ) => {
    if (props.purpose === "link") {
      props.onLinked?.(result as BittensorIdentity | undefined)
      return
    }
    await props.onSession?.(result as WalletSignInResult)
  }

  const signAccount = async (account: WalletAccount) => {
    await finish(
      props.purpose === "link"
        ? await linkBrowserWallet(account)
        : await signInWithBrowserWallet(account)
    )
  }

  const connect = (wallet?: InjectedWalletInfo) =>
    run(async () => {
      setConnectingWallet(wallet ?? null)
      const accounts = wallet
        ? await connectWalletSource(wallet.source)
        : await connectWallets()
      if (props.purpose === "sign-in" && accounts.length === 1) {
        await signAccount(accounts[0]!)
        return
      }
      setStep({ kind: "accounts", accounts })
    })

  const useAccount = (account: WalletAccount) => run(() => signAccount(account))

  // When sign-in opens in a browser with exactly one detected Substrate wallet
  // (e.g. Taostats), connect it right away instead of making the user click a
  // second "Connect wallet" button. Uses a reactive effect so a wallet that
  // injects shortly after mount still triggers auto-connect once.
  let autoConnected = false
  createEffect(detectedWallets, (wallets) => {
    if (
      autoConnected ||
      desktop ||
      props.purpose !== "sign-in" ||
      wallets.length !== 1
    ) {
      return
    }
    autoConnected = true
    void connect(wallets[0])
  })

  const startBtcli = () =>
    run(async () => {
      const flow = await startPastedSignatureSignIn({
        address: address(),
        purpose: props.purpose,
      })
      setPasted("")
      setStep({ kind: "btcli", flow })
    })

  const submitPasted = (flow: PastedSignatureFlow) =>
    run(async () => {
      await finish(
        props.purpose === "link"
          ? await finishPastedSignatureLink(flow.challengeId, pasted())
          : await finishPastedSignatureSignIn(flow.challengeId, pasted())
      )
    })

  /** False, never a throw, when the browser did not open: the link is shown. */
  const openApproval = async (url: string): Promise<boolean> => {
    try {
      const result = await window.dittoDesktop?.openExternal(url)
      return result?.ok === true
    } catch (caught) {
      console.warn("[bittensor] couldn't open the browser", caught)
      return false
    }
  }

  // Not through run(): it is busy for as long as the redeem poll runs.
  const reopenApproval = async (url: string) => {
    if (await openApproval(url)) return
    setStep((s) => (s.kind === "browser" ? { ...s, opened: false } : s))
  }

  const startApproval = () =>
    run(async () => {
      const flow = await startBrowserApproval({
        address: address(),
        origin: window.location.origin,
      })
      const opened = await openApproval(flow.url)
      setStep({ kind: "browser", flow, opened })
      polling?.abort()
      const controller = new AbortController()
      polling = controller
      const session = await pollRedeem({
        challengeId: flow.challengeId,
        verifier: flow.verifier,
        expiresAt: flow.expiresAt,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      await finish(session)
    })

  const back = () => {
    polling?.abort()
    polling = null
    setError(null)
    setStep({ kind: "start" })
  }

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const addressReady = () => address().trim().length > 0

  return (
    <div class="space-y-4">
      <Switch>
        <Match when={step().kind === "start" && !desktop}>
          <p class="text-sm text-muted-foreground">
            {props.purpose === "link" ? (
              <T>
                Connect your Bittensor wallet (Taostats, Talisman, SubWallet or
                Polkadot.js), choose your coldkey and approve the request.
              </T>
            ) : detectedWallets().length > 1 ? (
              <T>
                Choose a wallet extension to sign in with your Bittensor
                coldkey. Ditto never sees your keys.
              </T>
            ) : (
              <T>
                Sign in with your Bittensor coldkey. No email needed. Your
                wallet signs a one-time message; Ditto never sees your keys.
              </T>
            )}
          </p>
          <Show
            when={detectedWallets().length > 1}
            fallback={
              <Button
                class="h-11 w-full"
                disabled={busy()}
                onClick={() => void connect(detectedWallets()[0])}
              >
                <Show when={busy()} fallback={<Wallet class="h-4 w-4" />}>
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                <Show
                  when={busy() && connectingWallet()?.name}
                  fallback={
                    <Show
                      when={detectedWallets().length === 1}
                      fallback={<T>Connect wallet</T>}
                    >
                      <T>
                        Connect <Var>{detectedWallets()[0]!.name}</Var>
                      </T>
                    </Show>
                  }
                >
                  <T>
                    Connecting to <Var>{connectingWallet()!.name}</Var>…
                  </T>
                </Show>
              </Button>
            }
          >
            <ul class="space-y-2" aria-label={t(msg("Wallet extensions"))}>
              <For each={detectedWallets()} keyed={(w) => w.source}>
                {(wallet) => (
                  <li>
                    <Button
                      variant="outline"
                      class="h-11 w-full justify-start gap-3 rounded-md border-border bg-input px-3 font-medium shadow-none"
                      disabled={busy()}
                      onClick={() => void connect(wallet())}
                    >
                      <Show
                        when={
                          busy() &&
                          connectingWallet()?.source === wallet().source
                        }
                        fallback={
                          <Wallet class="h-4 w-4 shrink-0 text-muted-foreground" />
                        }
                      >
                        <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
                      </Show>
                      <span>{wallet().name}</span>
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Match>

        {/* Linking from the desktop app needs btcli: a link challenge is
            bound to this signed-in session, so the browser page cannot sign
            it. Without btcli, only the way forward is shown. */}
        <Match
          when={
            step().kind === "start" &&
            desktop &&
            props.purpose === "link" &&
            btcli() === false
          }
        >
          <p class="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
            <T>
              To link a coldkey from the desktop app, install btcli. You can
              also link one from Ditto in your browser.
            </T>
          </p>
        </Match>

        <Match when={step().kind === "start" && desktop}>
          <form
            class="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!addressReady() || btcliPending()) return
              if (btcli()) void startBtcli()
              else if (props.purpose === "sign-in") void startApproval()
            }}
          >
            <div class="space-y-2">
              <Label for="bittensor-coldkey">
                <T>Coldkey address</T>
              </Label>
              <Input
                id="bittensor-coldkey"
                value={address()}
                onInput={(e) => setAddress(e.currentTarget.value)}
                placeholder="5…"
                autocomplete="off"
                spellcheck={false}
                disabled={busy()}
                class="h-11 rounded-md bg-input px-3 font-mono text-sm shadow-none"
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  The public address of your coldkey. Ditto never reads your
                  wallet files.
                </T>
              </p>
            </div>
            <Show when={btcliPending()}>
              <p
                class="flex items-center gap-2 text-xs text-muted-foreground"
                role="status"
              >
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                <T>Checking for btcli…</T>
              </p>
            </Show>
            <Show when={btcli()}>
              <Button
                type="button"
                class="h-11 w-full"
                disabled={busy() || !addressReady()}
                onClick={() => void startBtcli()}
              >
                <T>Sign with btcli</T>
              </Button>
            </Show>
            <Show when={props.purpose === "sign-in"}>
              <Button
                type="button"
                variant={btcli() ? "outline" : "default"}
                class="h-11 w-full"
                disabled={busy() || !addressReady() || btcliPending()}
                onClick={() => void startApproval()}
              >
                <ExternalLink class="h-4 w-4" />
                <T>Approve in browser</T>
              </Button>
            </Show>
          </form>
        </Match>

        <Match when={step().kind === "accounts" && step()}>
          {(current) => {
            const accounts = () =>
              (current() as Extract<Step, { kind: "accounts" }>).accounts
            return (
              <div class="space-y-3">
                <p class="text-sm text-muted-foreground">
                  <T>
                    Choose your coldkey. Your wallet will ask you to approve.
                  </T>
                </p>
                <ul class="space-y-2" aria-label={t(msg("Wallet accounts"))}>
                  <For
                    each={accounts()}
                    keyed={(a) => `${a.source}:${a.address}`}
                  >
                    {(account) => (
                      <li>
                        <Button
                          variant="outline"
                          class="h-auto min-h-11 w-full justify-start gap-3 rounded-md border-border bg-input px-3 py-2 text-left shadow-none"
                          disabled={busy()}
                          onClick={() => void useAccount(account())}
                        >
                          <Wallet class="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span class="min-w-0">
                            <span class="block truncate text-sm font-medium">
                              {account().name}
                            </span>
                            <span class="block truncate font-mono text-xs text-muted-foreground">
                              {shortAddress(account().address)} ·{" "}
                              {walletDisplayName(account().source)}
                            </span>
                          </span>
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
                <Show
                  when={busy()}
                  fallback={
                    <Button
                      type="button"
                      variant="outline"
                      class="h-11 w-full"
                      onClick={back}
                    >
                      <T>Back</T>
                    </Button>
                  }
                >
                  <p
                    class="flex items-center gap-2 text-sm text-muted-foreground"
                    aria-live="polite"
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Approve the request in your wallet…</T>
                  </p>
                </Show>
              </div>
            )
          }}
        </Match>

        <Match when={step().kind === "btcli" && step()}>
          {(current) => {
            const flow = () =>
              (current() as Extract<Step, { kind: "btcli" }>).flow
            return (
              <form
                class="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitPasted(flow())
                }}
              >
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={flow().shell === "cmd"}
                    fallback={
                      <T>
                        Run this in your terminal and sign with your coldkey.
                        Then paste the signature btcli prints.
                      </T>
                    }
                  >
                    <T>
                      Run this in Command Prompt and sign with your coldkey.
                      Then paste the signature btcli prints.
                    </T>
                  </Show>
                </p>
                <div class="relative rounded-md bg-muted/60 p-3 pr-12">
                  <code
                    class="block font-mono text-xs leading-5 break-all"
                    data-testid="btcli-command"
                  >
                    {flow().command}
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="absolute top-1 right-1 min-h-11 min-w-11"
                    aria-label={t(msg("Copy command"))}
                    onClick={() => void copy(flow().command)}
                  >
                    <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
                      <Check class="h-4 w-4" />
                    </Show>
                  </Button>
                </div>
                <div class="space-y-2">
                  <Label for="bittensor-signature">
                    <T>Signature</T>
                  </Label>
                  <Textarea
                    id="bittensor-signature"
                    value={pasted()}
                    onInput={(e) => setPasted(e.currentTarget.value)}
                    placeholder="0x…"
                    spellcheck={false}
                    disabled={busy()}
                    class="font-mono text-xs"
                  />
                </div>
                <div class="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 flex-1"
                    disabled={busy()}
                    onClick={back}
                  >
                    <T>Back</T>
                  </Button>
                  <Button
                    type="submit"
                    class="h-11 flex-1"
                    disabled={busy() || !pasted().trim()}
                  >
                    <Show when={busy()}>
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    {props.purpose === "link" ? (
                      <T>Link coldkey</T>
                    ) : (
                      <T>Sign in</T>
                    )}
                  </Button>
                </div>
              </form>
            )
          }}
        </Match>

        <Match when={step().kind === "browser" && step()}>
          {(current) => {
            const state = () => current() as Extract<Step, { kind: "browser" }>
            return (
              <div class="space-y-3" aria-live="polite">
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={state().opened}
                    fallback={
                      <T>
                        Open this link in the browser where your wallet is
                        installed, then approve the request there.
                      </T>
                    }
                  >
                    <T>
                      We opened Ditto in your browser. Connect your wallet there
                      and approve the request for coldkey{" "}
                      <Var>{shortAddress(address())}</Var>.
                    </T>
                  </Show>
                </p>
                <div class="rounded-md bg-muted/60 p-3 text-center">
                  <p class="text-xs text-muted-foreground">
                    <T>The browser page shows this code</T>
                  </p>
                  <p
                    class="mt-1 font-mono text-2xl tracking-[0.3em]"
                    data-testid="approval-code"
                  >
                    {approvalCode(state().flow.challengeId)}
                  </p>
                </div>
                <Show when={!state().opened}>
                  <div class="relative rounded-md bg-muted/60 p-3 pr-12">
                    <code class="block font-mono text-xs break-all">
                      {state().flow.url}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="absolute top-1 right-1 min-h-11 min-w-11"
                      aria-label={t(msg("Copy link"))}
                      onClick={() => void copy(state().flow.url)}
                    >
                      <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
                        <Check class="h-4 w-4" />
                      </Show>
                    </Button>
                  </div>
                </Show>
                <Show when={busy()}>
                  <p class="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Waiting for approval…</T>
                  </p>
                </Show>
                <div class="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 flex-1"
                    onClick={() => void reopenApproval(state().flow.url)}
                  >
                    <ExternalLink class="h-4 w-4" />
                    <T>Open again</T>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 flex-1"
                    onClick={back}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </div>
            )
          }}
        </Match>
      </Switch>

      <Show when={error()}>
        {(ue) => (
          <div
            role="alert"
            class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <p class="font-medium">{ue().title}</p>
            <p class="mt-1 text-muted-foreground">{ue().message}</p>
            <Show when={ue().referenceId}>
              {(ref) => (
                <p class="mt-1 font-mono text-xs text-muted-foreground">
                  <T>
                    Reference: <Var>{ref()}</Var>
                  </T>
                </p>
              )}
            </Show>
          </div>
        )}
      </Show>

      <Show when={props.onCancel && step().kind === "start"}>
        <Button
          type="button"
          variant="ghost"
          class="h-11 w-full no-underline"
          disabled={busy()}
          onClick={() => props.onCancel?.()}
        >
          <T>Cancel</T>
        </Button>
      </Show>
    </div>
  )
}
