import { Check, Copy, Terminal, Wallet } from "lucide-solid"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { memoryEncryptionErrorMessage } from "@/api/memoryEncryptionErrors"
import type { WalletUnlockMode, WalletUnlockProof } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useInjectedBittensorWallets } from "@/hooks/useBittensorSignIn"
import { msg, T, useT } from "@/i18n"
import {
  type BtcliVaultFlow,
  connectMatchingBrowserWallet,
  matchingDesktopLocalWalletAddress,
  parseBtcliVaultSignature,
  signVaultUnlockWithBrowserWallet,
  signVaultUnlockWithDesktopLocalWallet,
  startBtcliVaultFlow,
} from "@/lib/bittensorVault"
import { shortAddress } from "@/lib/bittensorWallet"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"

interface WalletUnlockPromptProps {
  address: string
  cryptoType: "sr25519" | "ed25519"
  mode: WalletUnlockMode
  actionLabel: string
  pending?: boolean
  error?: string | null
  beforeSign?: () => boolean
  onProof: (proof: WalletUnlockProof) => Promise<void> | void
  onError?: (message: string | null) => void
  onUsePassphrase?: () => void
  testIdPrefix?: string
}

/**
 * Prompts the user to sign a `vault-unlock` challenge with the TAO coldkey
 * bound to their encrypted vault (Crucible, Taostats, Talisman, SubWallet,
 * Polkadot.js, Ditto Desktop local key, or btcli).
 *
 * In `wallet_challenge` mode (SR25519 / fallback), each unlock challenge is a
 * fresh single-use random message. In `ed25519_hkdf` mode, the challenge reuses
 * the vault's constant per-vault derivation message so the deterministic
 * signature reproduces the HKDF wrapping key.
 */
export default function WalletUnlockPrompt(props: WalletUnlockPromptProps) {
  const t = useT()
  const injectedWallets = useInjectedBittensorWallets()
  const desktop = isDesktopApp()
  const [signing, setSigning] = createSignal(false)
  const [localError, setLocalError] = createSignal<string | null>(null)
  const [hasDesktopLocalMatch, setHasDesktopLocalMatch] = createSignal(false)

  const [btcliOpen, setBtcliOpen] = createSignal(false)
  const [btcliFlow, setBtcliFlow] = createSignal<BtcliVaultFlow | null>(null)
  const [btcliPasted, setBtcliPasted] = createSignal("")
  const [copiedCmd, setCopiedCmd] = createSignal(false)

  let disposed = false
  let probeSeq = 0
  onCleanup(() => {
    disposed = true
  })

  createEffect(
    () => ({ address: props.address, cryptoType: props.cryptoType }),
    (target) => {
      const seq = ++probeSeq
      setHasDesktopLocalMatch(false)
      void matchingDesktopLocalWalletAddress(target).then((addr) => {
        if (!disposed && seq === probeSeq)
          setHasDesktopLocalMatch(addr !== null)
      })
    }
  )

  const prefix = () => props.testIdPrefix ?? "wallet-unlock"
  const busy = () => signing() || !!props.pending
  const shownError = () => props.error ?? localError()

  const reportError = (msgText: string | null) => {
    setLocalError(msgText)
    props.onError?.(msgText)
  }

  const handleWalletSign = async (source?: string) => {
    if (busy()) return
    if (props.beforeSign && !props.beforeSign()) return
    reportError(null)
    setSigning(true)
    try {
      const proof = hasDesktopLocalMatch()
        ? await signVaultUnlockWithDesktopLocalWallet()
        : await signVaultUnlockWithBrowserWallet(
            await connectMatchingBrowserWallet(
              { address: props.address, cryptoType: props.cryptoType },
              { source }
            )
          )
      if (disposed) return
      await props.onProof(proof)
    } catch (caught) {
      if (!disposed) {
        reportError(memoryEncryptionErrorMessage(caught, t))
      }
    } finally {
      if (!disposed) setSigning(false)
    }
  }

  const startBtcli = async () => {
    if (busy()) return
    if (props.beforeSign && !props.beforeSign()) return
    reportError(null)
    setSigning(true)
    try {
      const flow = await startBtcliVaultFlow({
        address: props.address,
        cryptoType: props.cryptoType,
        purpose: "vault-unlock",
      })
      if (disposed) return
      setBtcliFlow(flow)
      setBtcliOpen(true)
      setBtcliPasted("")
    } catch (caught) {
      if (!disposed) {
        reportError(memoryEncryptionErrorMessage(caught, t))
      }
    } finally {
      if (!disposed) setSigning(false)
    }
  }

  const submitBtcli = async (e: Event) => {
    e.preventDefault()
    const flow = btcliFlow()
    if (!flow || busy()) return
    reportError(null)
    setSigning(true)
    try {
      const signature = parseBtcliVaultSignature(btcliPasted())
      await props.onProof({ challengeId: flow.challengeId, signature })
      if (!disposed) {
        setBtcliOpen(false)
        setBtcliFlow(null)
        setBtcliPasted("")
      }
    } catch (caught) {
      if (!disposed) {
        reportError(memoryEncryptionErrorMessage(caught, t))
      }
    } finally {
      if (!disposed) setSigning(false)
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

  return (
    <div class="space-y-3" data-testid={`${prefix()}-prompt`}>
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
        <span class="flex items-center gap-1.5 font-mono text-foreground">
          <Wallet class="size-3.5 text-primary" aria-hidden="true" />
          {shortAddress(props.address)}
        </span>
        <Badge variant="secondary">
          {props.mode === "ed25519_hkdf"
            ? t(msg("Ed25519 key derivation"))
            : t(msg("SR25519 wallet challenge"))}
        </Badge>
      </div>

      <Show when={shownError()}>
        {(message) => (
          <p
            role="alert"
            data-testid={`${prefix()}-error`}
            class="text-xs text-destructive"
          >
            {message()}
          </p>
        )}
      </Show>

      <Show
        when={!btcliOpen()}
        fallback={
          <form onSubmit={submitBtcli} class="space-y-2.5">
            <div class="flex items-start gap-2 rounded-md bg-muted p-2.5">
              <code
                class="flex-1 break-all font-mono text-xs"
                data-testid={`${prefix()}-btcli-command`}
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
                {props.actionLabel}
              </Button>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                disabled={busy()}
                onClick={() => {
                  reportError(null)
                  setBtcliOpen(false)
                  setBtcliFlow(null)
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
              <Show when={!desktop || injectedWallets().length > 0}>
                <Show
                  when={!desktop && injectedWallets().length > 1}
                  fallback={
                    <Button
                      type="button"
                      class="min-h-11 w-full sm:w-auto"
                      data-testid={`${prefix()}-sign`}
                      disabled={busy()}
                      aria-busy={busy() ? "true" : "false"}
                      onClick={() =>
                        void handleWalletSign(injectedWallets()[0]?.source)
                      }
                    >
                      <Wallet class="mr-1.5 size-4" aria-hidden="true" />
                      {props.actionLabel}
                    </Button>
                  }
                >
                  <div class="flex flex-wrap gap-2">
                    <For each={injectedWallets()}>
                      {(wallet) => (
                        <Button
                          type="button"
                          class="min-h-11"
                          data-testid={`${prefix()}-sign-${wallet.source}`}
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
              </Show>
            }
          >
            <Button
              type="button"
              class="min-h-11 w-full sm:w-auto"
              data-testid={`${prefix()}-sign-local`}
              disabled={busy()}
              aria-busy={busy() ? "true" : "false"}
              onClick={() => void handleWalletSign()}
            >
              <Wallet class="mr-1.5 size-4" aria-hidden="true" />
              {props.actionLabel}
            </Button>
          </Show>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid={`${prefix()}-use-btcli`}
              disabled={busy()}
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
                data-testid={`${prefix()}-use-passphrase`}
                disabled={busy()}
                onClick={() => props.onUsePassphrase?.()}
              >
                <T>Use passphrase instead</T>
              </Button>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}
