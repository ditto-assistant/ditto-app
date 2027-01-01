import { App as CapacitorApp } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import { Check, Copy, ExternalLink, Loader2, Wallet } from "lucide-solid"
import {
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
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
  bittensorApprovalTarget,
  type BrowserApprovalFlow,
  clearPendingMobileApproval,
  desktopBtcliAvailable,
  finishPastedSignatureLink,
  finishPastedSignatureSignIn,
  linkBrowserWallet,
  parseBittensorNativeCallbackURL,
  type PastedSignatureFlow,
  type PendingMobileApproval,
  pollRedeem,
  RedeemCancelledError,
  savePendingMobileApproval,
  signInWithBrowserWallet,
  startBrowserApproval,
  startPastedSignatureSignIn,
  subWalletApprovalURL,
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
import { ConfirmCancelledError, withConfirmation } from "@/lib/confirmIdentity"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"

type Purpose = "sign-in" | "link"
type MobileApprovalTarget = "subwallet" | "browser"
type WalletProgress =
  | { kind: "connecting"; wallet: InjectedWalletInfo | null }
  | { kind: "approving"; source: string; name: string }

export type BittensorWalletFlowProps = {
  purpose: Purpose
  /** Sign-in: the custom token to sign in with. */
  onSession?: (session: WalletSignInResult) => void | Promise<void>
  /** Link: the coldkey now on the account. */
  onLinked?: (identity: BittensorIdentity | undefined) => void
  onCancel?: () => void
  /** Native mobile: resume an unexpired PKCE approval after app relaunch. */
  initialMobileApproval?: PendingMobileApproval | null
  /** Omit the browser start-step intro when an enclosing dialog already carries it. */
  hideIntro?: boolean
}

function WalletApprovalStatus(props: { purpose: Purpose; walletName: string }) {
  return (
    <Show
      when={props.purpose === "link"}
      fallback={
        <T>
          Approve the sign-in in <Var>{props.walletName}</Var>…
        </T>
      }
    >
      <T>
        Approve the request in <Var>{props.walletName}</Var>…
      </T>
    </Show>
  )
}

type Step =
  | { kind: "start" }
  | { kind: "accounts"; accounts: WalletAccount[] }
  | { kind: "btcli"; flow: PastedSignatureFlow }
  | { kind: "browser"; flow: BrowserApprovalFlow; opened: boolean }
  | {
      kind: "mobile"
      flow: PendingMobileApproval
      opened: boolean
      target: MobileApprovalTarget
    }
  | { kind: "no-btcli" }

/**
 * The steps of Sign in with Bittensor and of linking a coldkey (DITTO-2803).
 * Web and PWA sign with a browser wallet; desktop signs with btcli or hands
 * the request to the system browser; native iOS/Android uses PKCE wallet or
 * browser approval with deep-link return.
 */
export function BittensorWalletFlow(props: BittensorWalletFlowProps) {
  const t = useT()
  const native = Capacitor.isNativePlatform()
  const desktop = !native && isDesktopApp()
  const [step, setStep] = createSignal<Step>({ kind: "start" })
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<UserFacingError | null>(null)
  const [address, setAddress] = createSignal("")
  const [pasted, setPasted] = createSignal("")
  const [copied, setCopied] = createSignal(false)
  const detectedWallets = useInjectedBittensorWallets()
  const [walletProgress, setWalletProgress] =
    createSignal<WalletProgress | null>(null)
  const connectingWallet = () => {
    const progress = walletProgress()
    return progress?.kind === "connecting" ? progress.wallet : null
  }
  const approvingWallet = () => {
    const progress = walletProgress()
    return progress?.kind === "approving" ? progress : null
  }
  const activeWalletSource = () => {
    const progress = walletProgress()
    if (!progress) return null
    return progress.kind === "connecting"
      ? (progress.wallet?.source ?? null)
      : progress.source
  }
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
      if (
        caught instanceof RedeemCancelledError ||
        caught instanceof ConfirmCancelledError
      )
        return
      const ue = toUserFacingError(caught, t, { operation: operation() })
      console.warn("[bittensor]", ue.referenceId ?? "", ue.technical)
      setError(ue)
    } finally {
      setBusy(false)
      setWalletProgress(null)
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
    setWalletProgress({
      kind: "approving",
      source: account.source,
      name: walletDisplayName(account.source),
    })
    await finish(
      props.purpose === "link"
        ? await withConfirmation(
            "account:sign-in-methods",
            (user, passkeyProof) =>
              linkBrowserWallet(account, user, passkeyProof)
          )
        : await signInWithBrowserWallet(account)
    )
  }

  const connect = (wallet?: InjectedWalletInfo) =>
    run(async () => {
      setWalletProgress({ kind: "connecting", wallet: wallet ?? null })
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
      native ||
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
      const input = { address: address(), purpose: props.purpose }
      const flow =
        props.purpose === "link"
          ? await withConfirmation(
              "account:sign-in-methods",
              (user, passkeyProof) =>
                startPastedSignatureSignIn({ ...input, user, passkeyProof })
            )
          : await startPastedSignatureSignIn(input)
      setPasted("")
      setStep({ kind: "btcli", flow })
    })

  const submitPasted = (flow: PastedSignatureFlow) =>
    run(async () => {
      await finish(
        props.purpose === "link"
          ? await finishPastedSignatureLink(
              flow.challengeId,
              pasted(),
              "link",
              flow.user
            )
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

  /** False, never a throw, when the mobile browser/wallet link did not open. */
  const openMobileApproval = async (url: string): Promise<boolean> => {
    try {
      await InAppBrowser.openInExternalBrowser({ url })
      return true
    } catch (caught) {
      console.warn("[bittensor] couldn't open external browser", caught)
      return false
    }
  }

  /** Wakes redeem polling immediately when the user returns to the native app. */
  const createMobileWake = (challengeId: string) => (onWake: () => void) => {
    let disposed = false
    const handles: PluginListenerHandle[] = []
    const register = (promise: Promise<PluginListenerHandle>) => {
      void promise
        .then((handle) => {
          if (disposed) {
            void handle.remove().catch(() => undefined)
            return
          }
          handles.push(handle)
        })
        .catch(() => undefined)
    }
    register(
      CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) onWake()
      })
    )
    register(
      CapacitorApp.addListener("appUrlOpen", ({ url }) => {
        const parsed = parseBittensorNativeCallbackURL(url)
        if (parsed?.challengeId === challengeId) onWake()
      })
    )
    const onVisibility = () => {
      if (document.visibilityState === "visible") onWake()
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility)
    }
    return () => {
      disposed = true
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility)
      }
      for (const handle of handles) {
        void handle.remove().catch(() => undefined)
      }
    }
  }

  const pollMobileApproval = async (flow: PendingMobileApproval) => {
    polling?.abort()
    const controller = new AbortController()
    polling = controller
    try {
      const session = await pollRedeem({
        challengeId: flow.challengeId,
        verifier: flow.verifier,
        expiresAt: flow.expiresAt,
        signal: controller.signal,
        wake: createMobileWake(flow.challengeId),
      })
      if (controller.signal.aborted) return
      clearPendingMobileApproval(flow.challengeId)
      await finish(session)
    } catch (caught) {
      if (!(caught instanceof RedeemCancelledError)) {
        clearPendingMobileApproval(flow.challengeId)
      }
      throw caught
    }
  }

  const startMobileApproval = (target: MobileApprovalTarget) =>
    run(async () => {
      const { origin, apiBase } = bittensorApprovalTarget()
      const flow = await startBrowserApproval({
        address: address(),
        origin,
        client: "mobile",
        apiBase,
      })
      const pending: PendingMobileApproval = {
        challengeId: flow.challengeId,
        verifier: flow.verifier,
        expiresAt: flow.expiresAt,
        address: address().trim(),
        url: flow.url,
      }
      savePendingMobileApproval(pending)
      const launchUrl =
        target === "subwallet" ? subWalletApprovalURL(flow.url) : flow.url
      const opened = await openMobileApproval(launchUrl)
      setStep({ kind: "mobile", flow: pending, opened, target })
      await pollMobileApproval(pending)
    })

  // Not through run(): it is busy for as long as the redeem poll runs.
  const reopenMobileApproval = async (
    url: string,
    target: MobileApprovalTarget
  ) => {
    const launchUrl = target === "subwallet" ? subWalletApprovalURL(url) : url
    const opened = await openMobileApproval(launchUrl)
    setStep((s) => (s.kind === "mobile" ? { ...s, opened, target } : s))
  }

  onSettled(() => {
    const initial = props.initialMobileApproval
    if (!native || props.purpose !== "sign-in" || !initial) return
    setAddress(initial.address)
    setStep({
      kind: "mobile",
      flow: initial,
      opened: true,
      target: "browser",
    })
    void run(() => pollMobileApproval(initial))
  })

  const back = () => {
    polling?.abort()
    polling = null
    const current = step()
    if (current.kind === "mobile") {
      clearPendingMobileApproval(current.flow.challengeId)
    }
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
        <Match when={step().kind === "start" && !desktop && !native}>
          <Show when={props.purpose === "link" || !props.hideIntro}>
            <p class="text-sm text-muted-foreground">
              {props.purpose === "link" ? (
                <T>
                  Connect your Bittensor wallet (Taostats, Talisman, SubWallet
                  or Polkadot.js), choose your coldkey and approve the request.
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
          </Show>
          <Show
            when={detectedWallets().length > 1}
            fallback={
              <Button
                class="h-auto min-h-11 w-full py-2.5 text-center whitespace-normal"
                disabled={busy()}
                onClick={() => void connect(detectedWallets()[0])}
              >
                <Show
                  when={busy()}
                  fallback={<Wallet class="h-4 w-4 shrink-0" />}
                >
                  <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
                </Show>
                <span aria-live="polite">
                  <Switch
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
                    <Match when={busy() && approvingWallet()}>
                      {(wallet) => (
                        <WalletApprovalStatus
                          purpose={props.purpose}
                          walletName={wallet().name}
                        />
                      )}
                    </Match>
                    <Match when={busy() && connectingWallet()}>
                      {(wallet) => (
                        <T>
                          Connecting to <Var>{wallet().name}</Var>…
                        </T>
                      )}
                    </Match>
                  </Switch>
                </span>
              </Button>
            }
          >
            <div class="space-y-3">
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
                            busy() && activeWalletSource() === wallet().source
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
              <Show when={busy() && (approvingWallet() || connectingWallet())}>
                <p class="text-sm text-muted-foreground" aria-live="polite">
                  <Switch>
                    <Match when={approvingWallet()}>
                      {(wallet) => (
                        <WalletApprovalStatus
                          purpose={props.purpose}
                          walletName={wallet().name}
                        />
                      )}
                    </Match>
                    <Match when={connectingWallet()}>
                      {(wallet) => (
                        <T>
                          Connecting to <Var>{wallet().name}</Var>…
                        </T>
                      )}
                    </Match>
                  </Switch>
                </p>
              </Show>
            </div>
          </Show>
        </Match>

        {/* Native mobile: linking requires an authenticated browser session. */}
        <Match
          when={step().kind === "start" && native && props.purpose === "link"}
        >
          <p class="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
            <T>
              To link a coldkey, open Ditto in a browser with your Bittensor
              wallet.
            </T>
          </p>
        </Match>

        {/* Native mobile sign-in: PKCE approval via SubWallet Universal Link,
            system browser, or a copyable link for Nova Wallet / another device. */}
        <Match
          when={
            step().kind === "start" && native && props.purpose === "sign-in"
          }
        >
          <form
            class="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!addressReady()) return
              void startMobileApproval("subwallet")
            }}
          >
            <div class="space-y-2">
              <Label class="block" for="bittensor-coldkey">
                <T>Coldkey address</T>
              </Label>
              <Input
                id="bittensor-coldkey"
                value={address()}
                onInput={(e) => setAddress(e.currentTarget.value)}
                placeholder="5…"
                autocomplete="off"
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
                disabled={busy()}
                class="h-11 rounded-md bg-input px-3 font-mono text-sm shadow-none"
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Paste your public coldkey address. You'll approve a one-time
                  message in your wallet app or browser. Ditto never sees your
                  keys.
                </T>
              </p>
            </div>
            <Button
              type="button"
              class="h-11 w-full"
              disabled={busy() || !addressReady()}
              data-testid="bittensor-open-subwallet"
              onClick={() => void startMobileApproval("subwallet")}
            >
              <Show when={busy()} fallback={<Wallet class="h-4 w-4" />}>
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              <T>Open in SubWallet</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              class="h-11 w-full"
              disabled={busy() || !addressReady()}
              data-testid="bittensor-open-browser"
              onClick={() => void startMobileApproval("browser")}
            >
              <ExternalLink class="h-4 w-4" />
              <T>Approve in browser or another wallet</T>
            </Button>
            <p class="text-xs text-muted-foreground">
              <T>
                Using Nova Wallet or a desktop wallet? Tap “Approve in browser
                or another wallet” to copy the approval link.
              </T>
            </p>
          </form>
        </Match>

        <Match when={step().kind === "mobile" && step()}>
          {(current) => {
            const state = () => current() as Extract<Step, { kind: "mobile" }>
            return (
              <div class="space-y-3" aria-live="polite">
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={state().opened}
                    fallback={
                      <T>
                        Copy this link and open it in SubWallet, Nova Wallet's
                        browser, or a browser with your wallet installed.
                      </T>
                    }
                  >
                    <Show
                      when={state().target === "subwallet"}
                      fallback={
                        <T>
                          Approve the request for coldkey{" "}
                          <Var>{shortAddress(state().flow.address)}</Var> in
                          your browser or wallet app, then return to Ditto.
                        </T>
                      }
                    >
                      <T>
                        We opened SubWallet. Confirm this code and approve the
                        request for coldkey{" "}
                        <Var>{shortAddress(state().flow.address)}</Var>, then
                        return to Ditto.
                      </T>
                    </Show>
                  </Show>
                </p>
                <div class="rounded-md bg-muted/60 p-3 text-center">
                  <p class="text-xs text-muted-foreground">
                    <T>The approval page shows this code</T>
                  </p>
                  <p
                    class="mt-1 font-mono text-2xl tracking-[0.3em]"
                    data-testid="approval-code"
                  >
                    {approvalCode(state().flow.challengeId)}
                  </p>
                </div>
                <div class="space-y-1.5">
                  <div class="relative rounded-md bg-muted/60 p-3 pr-12">
                    <code
                      class="block font-mono text-xs break-all"
                      data-testid="mobile-approval-url"
                    >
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
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Using Nova Wallet or another device? Copy this link and
                      open it in your wallet's browser.
                    </T>
                  </p>
                </div>
                <Show when={busy()}>
                  <p class="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Waiting for approval…</T>
                  </p>
                </Show>
                <div class="flex flex-col gap-2">
                  <div class="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      class="h-11 flex-1"
                      onClick={() =>
                        void reopenMobileApproval(state().flow.url, "subwallet")
                      }
                    >
                      <Wallet class="h-4 w-4" />
                      <T>Open SubWallet</T>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      class="h-11 flex-1"
                      onClick={() =>
                        void reopenMobileApproval(state().flow.url, "browser")
                      }
                    >
                      <ExternalLink class="h-4 w-4" />
                      <T>Open browser</T>
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11 w-full"
                    onClick={() => {
                      back()
                      props.onCancel?.()
                    }}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </div>
            )
          }}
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
              <Label class="block" for="bittensor-coldkey">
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
                    <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
                    <Show
                      when={approvingWallet()}
                      fallback={<T>Approve the request in your wallet…</T>}
                    >
                      {(wallet) => (
                        <WalletApprovalStatus
                          purpose={props.purpose}
                          walletName={wallet().name}
                        />
                      )}
                    </Show>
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
                  <Label class="block" for="bittensor-signature">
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
