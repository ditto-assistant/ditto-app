import {
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
  Terminal,
  Wallet,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { BittensorIdentity } from "@/api/bittensorAuth"
import { memoryEncryptionErrorMessage } from "@/api/memoryEncryptionErrors"
import type { SetupWalletKeyringInput, WalletUnlockMode } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useInjectedBittensorWallets } from "@/hooks/useBittensorSignIn"
import { useSetupVaultWithWallet } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import {
  type BtcliVaultFlow,
  connectMatchingBrowserWallet,
  matchingDesktopLocalWalletAddress,
  normalizeWalletCryptoType,
  parseBtcliVaultSignature,
  recommendedWalletEncryptionMode,
  signVaultSetupWithBrowserWallet,
  signVaultSetupWithDesktopLocalWallet,
  startBtcliVaultFlow,
} from "@/lib/bittensorVault"
import { shortAddress } from "@/lib/bittensorWallet"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
import RecoveryKit from "./RecoveryKit"

export interface WalletVaultCreatedInfo {
  address: string
  cryptoType: "sr25519" | "ed25519"
  mode: WalletUnlockMode
}

interface WalletVaultSetupCardProps {
  /** Active `sign-in` Bittensor coldkeys linked to this account. */
  identities: BittensorIdentity[]
  purpose?: "memories"
  onCreated: () => void
  onCreatedWithWallet?: (info: WalletVaultCreatedInfo) => void
  onSetupStarted?: () => void
  onSetupFailed?: () => void
  onRecoveryCodeShown?: () => void
  /** Switches back to the standard passphrase setup form. */
  onUsePassphrase?: () => void
}

/**
 * First-time Bittensor (TAO) wallet vault setup and one-time recovery kit handoff.
 *
 * Uses deterministic HKDF-SHA256 derivation (`ed25519_hkdf`) for Ed25519 coldkeys
 * and single-use wallet-challenge envelope release (`wallet_challenge`) for
 * SR25519 coldkeys — never deriving a KEK from a randomized sr25519 signature.
 */
export default function WalletVaultSetupCard(props: WalletVaultSetupCardProps) {
  const t = useT()
  const setup = useSetupVaultWithWallet()
  const injectedWallets = useInjectedBittensorWallets()
  const desktop = isDesktopApp()

  const [selectedId, setSelectedId] = createSignal("")
  const [signing, setSigning] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [recoveryCode, setRecoveryCode] = createSignal<string | null>(null)
  const [createdInfo, setCreatedInfo] =
    createSignal<WalletVaultCreatedInfo | null>(null)
  const [saved, setSaved] = createSignal(false)
  const [understoodLoss, setUnderstoodLoss] = createSignal(false)
  const [hasDesktopLocalMatch, setHasDesktopLocalMatch] = createSignal(false)

  // btcli copy/paste fallback state
  const [btcliOpen, setBtcliOpen] = createSignal(false)
  const [btcliFlow, setBtcliFlow] = createSignal<BtcliVaultFlow | null>(null)
  const [btcliPasted, setBtcliPasted] = createSignal("")
  const [copiedCmd, setCopiedCmd] = createSignal(false)

  let disposed = false
  let probeSeq = 0
  onCleanup(() => {
    disposed = true
  })

  const selectedIdentity = createMemo<BittensorIdentity | undefined>(() => {
    const id = selectedId()
    return (
      props.identities.find((item) => item.id === id) ?? props.identities[0]
    )
  })

  const cryptoType = createMemo(
    () => normalizeWalletCryptoType(selectedIdentity()?.cryptoType) ?? "sr25519"
  )

  const expectedMode = createMemo(() =>
    recommendedWalletEncryptionMode(cryptoType())
  )

  createEffect(
    () => selectedIdentity(),
    (identity) => {
      const seq = ++probeSeq
      setHasDesktopLocalMatch(false)
      if (!identity) return
      void matchingDesktopLocalWalletAddress(identity).then((addr) => {
        if (!disposed && seq === probeSeq)
          setHasDesktopLocalMatch(addr !== null)
      })
    }
  )

  // Guard against accidental tab close / reload while the one-time recovery kit
  // is on screen or vault creation is in flight.
  createEffect(
    () => !!recoveryCode() || setup.isPending,
    (guarded) => {
      if (!guarded) return
      const guard = (e: BeforeUnloadEvent) => {
        e.preventDefault()
        e.returnValue = ""
      }
      window.addEventListener("beforeunload", guard)
      return () => window.removeEventListener("beforeunload", guard)
    }
  )

  const submitSetup = async (input: SetupWalletKeyringInput) => {
    props.onSetupStarted?.()
    try {
      const res = await setup.mutate(input)
      if (disposed) return
      const wallet = res.keyring.wallet
      setCreatedInfo({
        address: wallet?.address ?? selectedIdentity()?.address ?? "",
        cryptoType: wallet?.cryptoType ?? cryptoType(),
        mode: wallet?.mode ?? expectedMode(),
      })
      setBtcliOpen(false)
      setBtcliFlow(null)
      setBtcliPasted("")
      setError(null)
      setRecoveryCode(res.recoveryCode)
      props.onRecoveryCodeShown?.()
    } catch (caught) {
      if (!disposed) {
        setError(memoryEncryptionErrorMessage(caught, t))
        props.onSetupFailed?.()
      }
    }
  }

  const handleWalletSign = async (source?: string) => {
    const identity = selectedIdentity()
    if (!identity || signing() || setup.isPending) return
    setError(null)
    setSigning(true)
    try {
      const payload = hasDesktopLocalMatch()
        ? await signVaultSetupWithDesktopLocalWallet()
        : await signVaultSetupWithBrowserWallet(
            await connectMatchingBrowserWallet(identity, { source })
          )
      if (disposed) return
      await submitSetup(payload)
    } catch (caught) {
      if (!disposed) {
        setError(memoryEncryptionErrorMessage(caught, t))
      }
    } finally {
      if (!disposed) setSigning(false)
    }
  }

  const startBtcli = async () => {
    const identity = selectedIdentity()
    if (!identity || signing() || setup.isPending) return
    setError(null)
    setSigning(true)
    try {
      const flow = await startBtcliVaultFlow({
        address: identity.address,
        cryptoType: cryptoType(),
        purpose: "vault-setup",
      })
      if (disposed) return
      setBtcliFlow(flow)
      setBtcliOpen(true)
      setBtcliPasted("")
    } catch (caught) {
      if (!disposed) {
        setError(memoryEncryptionErrorMessage(caught, t))
      }
    } finally {
      if (!disposed) setSigning(false)
    }
  }

  const submitBtcli = async (e: Event) => {
    e.preventDefault()
    const flow = btcliFlow()
    if (!flow || setup.isPending) return
    setError(null)
    try {
      const signature = parseBtcliVaultSignature(btcliPasted())
      await submitSetup({
        challengeId: flow.challengeId,
        signature,
        mode: flow.mode,
      })
    } catch (caught) {
      if (!disposed) {
        setError(memoryEncryptionErrorMessage(caught, t))
      }
    }
  }

  const copyCommand = async () => {
    const cmd = btcliFlow()?.command
    if (!cmd) return
    try {
      await navigator.clipboard.writeText(cmd)
      setCopiedCmd(true)
      setTimeout(() => {
        if (!disposed) setCopiedCmd(false)
      }, 2000)
    } catch {
      toast.error(
        t(msg("Couldn't copy. Select the command and copy it manually."))
      )
    }
  }

  const copyRecovery = async () => {
    const code = recoveryCode()
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      toast.success(t(msg("Recovery code copied")))
    } catch {
      toast.error(
        t(msg("Couldn't copy. Select the code and copy it manually."))
      )
    }
  }

  const busy = () => signing() || setup.isPending

  return (
    <Show
      when={recoveryCode()}
      fallback={
        <div
          class={
            props.purpose === "memories"
              ? "space-y-3"
              : "mx-auto max-w-lg rounded-lg border bg-card p-6"
          }
          data-testid="wallet-vault-setup-card"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="flex items-center gap-2 text-base font-semibold">
              <Wallet class="h-5 w-5 text-primary" aria-hidden="true" />
              <Show
                when={props.purpose === "memories"}
                fallback={<T>Set up your vault with your TAO wallet</T>}
              >
                <T>Protect with your TAO wallet</T>
              </Show>
            </h3>
            <Badge variant="secondary" data-testid="wallet-vault-mode-badge">
              {expectedMode() === "ed25519_hkdf"
                ? t(msg("Ed25519 key derivation"))
                : t(msg("SR25519 wallet challenge"))}
            </Badge>
          </div>

          <p class="text-sm text-muted-foreground">
            <Show
              when={expectedMode() === "ed25519_hkdf"}
              fallback={
                <T>
                  Your SR25519 coldkey signs a fresh one-time challenge to
                  protect your vault without typing a passphrase. Your private
                  key never leaves your wallet, and you'll get a one-time
                  recovery kit next.
                </T>
              }
            >
              <T>
                Your Ed25519 coldkey signs a fixed derivation message to derive
                your vault wrapping key ephemerally without typing a passphrase.
                Your private key never leaves your wallet, the signature is
                never stored, and you'll get a one-time recovery kit next.
              </T>
            </Show>
          </p>

          <Show when={selectedIdentity()}>
            {(identity) => (
              <div class="rounded-lg border border-border bg-muted/40 p-3 text-sm">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-mono text-xs text-foreground">
                    {shortAddress(identity().address)}
                  </span>
                  <span class="text-xs uppercase text-muted-foreground">
                    {identity().cryptoType}
                  </span>
                </div>
                <Show when={props.identities.length > 1}>
                  <div class="mt-2 flex flex-wrap gap-1.5">
                    <For each={props.identities}>
                      {(item) => (
                        <Button
                          type="button"
                          size="sm"
                          variant={
                            item.id === identity().id ? "default" : "outline"
                          }
                          disabled={busy()}
                          onClick={() => {
                            setSelectedId(item.id)
                            setBtcliOpen(false)
                            setBtcliFlow(null)
                            setError(null)
                          }}
                        >
                          {shortAddress(item.address)} ({item.cryptoType})
                        </Button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </Show>

          <Show when={error()}>
            {(message) => (
              <p
                role="alert"
                data-testid="wallet-vault-setup-error"
                class="text-xs text-destructive"
              >
                {message()}
              </p>
            )}
          </Show>

          <Show
            when={!btcliOpen()}
            fallback={
              <form onSubmit={submitBtcli} class="space-y-3">
                <p class="text-xs text-muted-foreground">
                  <T>
                    Run this command with btcli, then paste the signature it
                    prints:
                  </T>
                </p>
                <div class="flex items-start gap-2 rounded-md bg-muted p-2.5">
                  <code
                    class="flex-1 break-all font-mono text-xs"
                    data-testid="wallet-vault-btcli-command"
                  >
                    {btcliFlow()?.command}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={copyCommand}
                    aria-label={t(msg("Copy command"))}
                  >
                    <Show
                      when={copiedCmd()}
                      fallback={<Copy class="size-3.5" aria-hidden="true" />}
                    >
                      <Check class="size-3.5" aria-hidden="true" />
                    </Show>
                  </Button>
                </div>
                <Input
                  type="text"
                  class="min-h-11 font-mono text-xs"
                  placeholder={t(msg("Paste 0x… signature from btcli"))}
                  aria-label={t(msg("Paste signature from btcli"))}
                  value={btcliPasted()}
                  onInput={(e) => setBtcliPasted(e.currentTarget.value)}
                  disabled={busy()}
                />
                <div class="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    class="min-h-11 flex-1"
                    disabled={!btcliPasted().trim() || busy()}
                    aria-busy={busy() ? "true" : "false"}
                  >
                    <T>Verify signature &amp; continue</T>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    disabled={busy()}
                    onClick={() => {
                      setBtcliOpen(false)
                      setBtcliFlow(null)
                      setError(null)
                    }}
                  >
                    <T>Back</T>
                  </Button>
                </div>
              </form>
            }
          >
            <div class="space-y-2">
              <Show
                when={hasDesktopLocalMatch()}
                fallback={
                  <Show
                    when={!desktop && injectedWallets().length > 1}
                    fallback={
                      <Button
                        type="button"
                        class="min-h-11 w-full"
                        data-testid="wallet-vault-setup-sign"
                        disabled={
                          busy() ||
                          !selectedIdentity() ||
                          (desktop && injectedWallets().length === 0)
                        }
                        aria-busy={busy() ? "true" : "false"}
                        onClick={() =>
                          void handleWalletSign(injectedWallets()[0]?.source)
                        }
                      >
                        <ShieldCheck class="mr-1.5 size-4" aria-hidden="true" />
                        <Show
                          when={injectedWallets()[0]}
                          fallback={<T>Sign with TAO wallet</T>}
                        >
                          {(wallet) => (
                            <T>
                              Sign with <span>{wallet().name}</span>
                            </T>
                          )}
                        </Show>
                      </Button>
                    }
                  >
                    <div class="flex flex-wrap gap-2">
                      <For each={injectedWallets()}>
                        {(wallet) => (
                          <Button
                            type="button"
                            class="min-h-11 flex-1"
                            data-testid={`wallet-vault-setup-sign-${wallet.source}`}
                            disabled={busy()}
                            aria-busy={busy() ? "true" : "false"}
                            onClick={() => void handleWalletSign(wallet.source)}
                          >
                            <Wallet class="mr-1.5 size-4" aria-hidden="true" />
                            {wallet.name}
                          </Button>
                        )}
                      </For>
                    </div>
                  </Show>
                }
              >
                <Button
                  type="button"
                  class="min-h-11 w-full"
                  data-testid="wallet-vault-setup-sign-local"
                  disabled={busy()}
                  aria-busy={busy() ? "true" : "false"}
                  onClick={() => void handleWalletSign()}
                >
                  <ShieldCheck class="mr-1.5 size-4" aria-hidden="true" />
                  <T>Continue with this computer's TAO key</T>
                </Button>
              </Show>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="wallet-vault-use-btcli"
                  disabled={busy() || !selectedIdentity()}
                  onClick={() => void startBtcli()}
                >
                  <Terminal class="mr-1.5 size-3.5" aria-hidden="true" />
                  <T>Sign with btcli instead</T>
                </Button>
                <Show when={props.onUsePassphrase}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="wallet-vault-switch-passphrase"
                    disabled={busy()}
                    onClick={() => props.onUsePassphrase?.()}
                  >
                    <KeyRound class="mr-1.5 size-3.5" aria-hidden="true" />
                    <T>Use a passphrase instead</T>
                  </Button>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      }
    >
      {(code) => (
        <div
          class="mx-auto max-w-lg rounded-lg border border-[var(--status-warning,theme(colors.amber.500))] bg-card p-6"
          data-testid="wallet-vault-recovery-step"
        >
          <h3
            ref={(el) => queueMicrotask(() => el.focus())}
            tabindex="-1"
            class="text-base font-semibold outline-none"
          >
            <T>Save your recovery kit</T>
          </h3>
          <p class="mt-2 text-sm text-muted-foreground">
            <T>
              This is shown only once. Download the PDF to print or store in
              your password manager. It lets you recover your vault if you ever
              lose access to your TAO coldkey.
            </T>
          </p>
          <Show when={createdInfo()?.mode === "wallet_challenge"}>
            <p class="mt-2 text-sm font-medium">
              <T>
                Keep this code even while you have your wallet. If something
                goes badly wrong on our side, your wallet alone may not be
                enough to unlock your vault.
              </T>
            </p>
          </Show>
          <RecoveryKit code={code()} />
          <code
            class="mt-4 block w-full select-all break-all rounded-md bg-muted p-3 font-mono text-sm"
            data-testid="secrets-recovery-code"
          >
            {code()}
          </code>
          <div class="mt-4 flex gap-2">
            <Button variant="outline" class="flex-1" onClick={copyRecovery}>
              <T>Copy code</T>
            </Button>
          </div>
          <label class="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              class="mt-0.5"
              checked={saved()}
              onChange={(e) => setSaved(e.currentTarget.checked)}
              data-testid="secrets-recovery-ack"
            />
            <span>
              <T>I've saved my recovery code somewhere safe.</T>
            </span>
          </label>
          <label class="mt-2 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              class="mt-0.5"
              checked={understoodLoss()}
              onChange={(e) => setUnderstoodLoss(e.currentTarget.checked)}
              data-testid="secrets-recovery-loss-ack"
            />
            <span>
              <T>
                I understand that if I lose both my TAO coldkey and this
                recovery code, I can't unlock my vault again. Encrypted memories
                stay readable in Ditto, but anything I sealed in my vault is
                gone for good.
              </T>
            </span>
          </label>
          <Button
            class="mt-4 w-full"
            data-testid="wallet-vault-recovery-continue"
            disabled={!saved() || !understoodLoss()}
            onClick={() => {
              const info = createdInfo()
              setRecoveryCode(null)
              if (info) props.onCreatedWithWallet?.(info)
              props.onCreated()
            }}
          >
            <T>Continue</T>
          </Button>
        </div>
      )}
    </Show>
  )
}
