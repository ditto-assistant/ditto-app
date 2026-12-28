import { ChevronDown, Loader2, Lock, ShieldCheck, Wallet } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { GraphEncryption } from "@/api/memoryEncryption"
import {
  enrolBlockedMessage,
  memoryEncryptionErrorMessage,
} from "@/api/memoryEncryptionErrors"
import type { WalletUnlockProof } from "@/api/secrets"
import VaultSetupCard from "@/components/modals/Settings/secrets/VaultSetupCard"
import WalletUnlockPrompt from "@/components/modals/Settings/secrets/WalletUnlockPrompt"
import WalletVaultSetupCard, {
  type WalletVaultCreatedInfo,
} from "@/components/modals/Settings/secrets/WalletVaultSetupCard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useBittensorSignInIdentities } from "@/hooks/useBittensorSignIn"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useEnableGraphEncryption,
  useGraphEncryption,
  useInvalidateGraphEncryption,
  useUnsealGraph,
} from "@/hooks/useMemoryEncryption"
import {
  useVerifyWalletVaultUnlock,
  WalletUnlockIncompleteError,
} from "@/hooks/useSecrets"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { shortAddress } from "@/lib/bittensorWallet"

/** One storage policy. Never call a partial or unfinished conversion encrypted. */
export function memoryEncryptionStatus(
  s: GraphEncryption
): "off" | "partial" | "working" | "attention" | "decrypting" | "done" {
  if (!s.enrolled) return "off"
  if (s.backfillState === "decrypting") return "decrypting"
  if (s.backfillState === "failed" || s.tier !== "standard") return "attention"
  if (s.backfillState === "pending" || s.backfillState === "running")
    return "working"
  if (s.subjectTextMode !== "encrypted" || s.embeddingMode !== "encrypted")
    return "partial"
  if (s.backfillState !== "done" || s.unencryptedMemories !== 0)
    return "attention"
  return "done"
}

export function GraphEncryptionPanel(props: {
  kg: Accessor<string>
  managedBySovereign?: boolean
}) {
  const t = useT()
  const { locale } = useAppLocale()
  const query = useGraphEncryption(props.kg)
  const walletIdentities = useBittensorSignInIdentities()
  const enable = useEnableGraphEncryption()
  const invalidate = useInvalidateGraphEncryption()
  const unseal = useUnsealGraph()
  const verifyWallet = useVerifyWalletVaultUnlock()
  const { showConfirmationDialog } = useConfirmationDialog()
  const headingID = createUniqueId()
  const passphraseID = createUniqueId()
  const consentID = createUniqueId()
  const [passphrase, setPassphrase] = createSignal("")
  const [preferPassphrase, setPreferPassphrase] = createSignal(false)
  const [lockedSetupMode, setLockedSetupMode] = createSignal<
    "wallet" | "passphrase" | null
  >(null)
  const [walletCreated, setWalletCreated] =
    createSignal<WalletVaultCreatedInfo | null>(null)
  const [verifyOpen, setVerifyOpen] = createSignal(false)
  const [verifySuccess, setVerifySuccess] = createSignal(false)
  const [verifyError, setVerifyError] = createSignal<string | null>(null)
  const [draft, setDraft] = createSignal<{
    kgID: string
    needsVault: boolean
  } | null>(null)
  const [holdRecovery, setHoldRecovery] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
    setPassphrase("")
    setDraft(null)
    setLockedSetupMode(null)
  })
  createEffect(
    props.kg,
    () => {
      setPassphrase("")
      setVerifyOpen(false)
      setVerifySuccess(false)
      setVerifyError(null)
      setPreferPassphrase(false)
      // Keep the one-time recovery kit visible even if the graph changes.
      // Its acknowledgement must NEVER authorize the newly selected graph.
      if (!holdRecovery()) {
        setDraft(null)
        setLockedSetupMode(null)
      }
    },
    { defer: true }
  )
  const state = createMemo(() => (query.isSuccess ? query.data : undefined))
  const boundWallet = createMemo<WalletVaultCreatedInfo | null>(() => {
    const s = state()
    if (s?.walletUnlockMode && s.walletAddress && s.walletCryptoType) {
      return {
        address: s.walletAddress,
        cryptoType: s.walletCryptoType,
        mode: s.walletUnlockMode,
      }
    }
    return walletCreated()
  })
  const hasWalletIdentity = () => walletIdentities.identities().length > 0
  const status = () => {
    const s = state()
    return s ? memoryEncryptionStatus(s) : "off"
  }
  let panel: HTMLElement | undefined
  createEffect(
    () => query.isError || status() !== "off",
    (active) => {
      const disclosure = panel?.closest<HTMLDetailsElement>(
        "details[data-space-protection]"
      )
      if (active && disclosure) disclosure.open = true
    }
  )
  const needsVault = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    s.enableBlockedReason === "vault_not_configured"
  const canStart = (s: GraphEncryption) =>
    !props.managedBySovereign &&
    s.unifiedEncryptionAvailable === true &&
    (s.canEnableEncryption === true || needsVault(s))
  const actionLabel = () => t(msg("Add Space protection"))
  const statusLabel = () =>
    ({
      off: t(msg("Standard protection")),
      partial: t(msg("Setup incomplete")),
      working: t(msg("Encrypting…")),
      attention: t(msg("Needs attention")),
      decrypting: t(msg("Decrypting…")),
      done: t(msg("Extra protection on")),
    })[status()]
  const submit = (pass: string, kgID: string) => {
    if (disposed || kgID !== props.kg() || !pass || enable.isPending) return
    const s = state()
    if (!s || s.kgId !== kgID || !canStart(s)) return
    enable
      .mutate({ kgID, passphrase: pass })
      .then(() => {
        if (!disposed) {
          setDraft(null)
          setHoldRecovery(false)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!disposed) setPassphrase("")
      })
  }
  const submitWallet = async (walletProof: WalletUnlockProof, kgID: string) => {
    if (disposed || kgID !== props.kg() || enable.isPending) return
    const s = state()
    if (!s || s.kgId !== kgID || !canStart(s)) return
    try {
      await enable.mutate({ kgID, walletProof })
      if (!disposed) {
        setDraft(null)
        setHoldRecovery(false)
      }
    } catch {
      // useEnableGraphEncryption already reports the refusal toast; do not
      // propagate backend enable failures back into WalletUnlockPrompt as
      // wallet-signing errors, and keep the draft open for retry.
    }
  }
  const verifyWalletUnlock = async (walletProof: WalletUnlockProof) => {
    if (disposed || verifyWallet.isPending) return
    const targetKg = props.kg()
    setVerifyError(null)
    try {
      await verifyWallet.mutate(walletProof)
      if (!disposed && props.kg() === targetKg) {
        setVerifySuccess(true)
        setVerifyOpen(false)
      }
    } catch (caught) {
      if (!disposed && props.kg() === targetKg) {
        setVerifySuccess(false)
        setVerifyError(
          caught instanceof WalletUnlockIncompleteError
            ? caught.message
            : memoryEncryptionErrorMessage(caught, t)
        )
      }
    }
  }
  const begin = () => {
    const s = state()
    if (!s || s.kgId !== props.kg() || !canStart(s) || enable.isPending) return
    setDraft({ kgID: props.kg(), needsVault: needsVault(s) })
  }

  return (
    <section
      ref={(element) => {
        panel = element
      }}
      aria-labelledby={headingID}
      class="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5"
      data-testid="memory-encryption-settings"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3
          id={headingID}
          class="flex items-center gap-2 text-base font-semibold"
        >
          <Lock class="size-4" aria-hidden="true" />
          <T>Cloud encryption for this Space</T>
        </h3>
        <Show when={state() && !query.isError}>
          <span
            role="status"
            class={[
              "flex shrink-0 items-center gap-1.5 text-sm",
              {
                "text-emerald-600 dark:text-emerald-500": status() === "done",
                "text-muted-foreground": status() !== "done",
              },
            ]}
          >
            <Show when={status() === "done"}>
              <ShieldCheck class="size-4" aria-hidden="true" />
            </Show>
            <Show when={status() === "working"}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            {statusLabel()}
          </span>
        </Show>
      </div>
      <p class="text-sm text-muted-foreground">
        <Show
          when={boundWallet() || hasWalletIdentity()}
          fallback={
            <T>
              Use a passphrase for an additional layer of protection. Ditto can
              still use these memories for cloud answers.
            </T>
          }
        >
          <T>
            Use your TAO wallet or a passphrase for additional protection. Ditto
            can still use these memories for cloud answers.
          </T>
        </Show>
      </p>
      <Show when={status() === "done" && !query.isError}>
        <p class="text-sm text-muted-foreground">
          <T>
            This setting protects saved memories. Ditto can still read them to
            answer you. Some of your content isn't covered yet, such as uploaded
            files.
          </T>
          <Show when={(state()?.notYetProtected ?? []).length > 0}>
            {" "}
            <T>See the list under "About encryption".</T>
          </Show>
        </p>
      </Show>
      <Show when={status() === "done" ? boundWallet() : null}>
        {(wallet) => (
          <div
            class="space-y-2 rounded-lg border border-border bg-muted/30 p-3"
            data-testid="memory-encryption-wallet-status"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="flex items-center gap-1.5 font-medium text-foreground">
                <Wallet class="size-3.5 text-primary" aria-hidden="true" />
                <T>Protected by TAO wallet</T>
                <span class="font-mono text-muted-foreground">
                  {shortAddress(wallet().address)}
                </span>
              </span>
              <Badge variant="secondary">
                {wallet().mode === "ed25519_hkdf"
                  ? t(msg("Ed25519 key derivation"))
                  : t(msg("SR25519 wallet challenge"))}
              </Badge>
            </div>
            <Show when={verifySuccess()}>
              <p
                class="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-500"
                data-testid="memory-encryption-wallet-verified"
              >
                <ShieldCheck class="size-3.5" aria-hidden="true" />
                <T>Wallet unlock verified — encrypted memory key opened.</T>
              </p>
            </Show>
            <Show
              when={verifyOpen()}
              fallback={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="memory-encryption-verify-wallet-open"
                  onClick={() => {
                    setVerifySuccess(false)
                    setVerifyError(null)
                    setVerifyOpen(true)
                  }}
                >
                  <T>Verify wallet unlock</T>
                </Button>
              }
            >
              <div class="space-y-2 pt-1">
                <WalletUnlockPrompt
                  address={wallet().address}
                  cryptoType={wallet().cryptoType}
                  mode={wallet().mode}
                  actionLabel={t(msg("Sign to verify unlock"))}
                  pending={verifyWallet.isPending}
                  error={verifyError()}
                  onError={setVerifyError}
                  onProof={verifyWalletUnlock}
                  testIdPrefix="memory-encryption-verify-wallet"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={verifyWallet.isPending}
                  onClick={() => setVerifyOpen(false)}
                >
                  <T>Close</T>
                </Button>
              </div>
            </Show>
          </div>
        )}
      </Show>
      <Show when={query.isError}>
        <div role="alert" class="space-y-2">
          <p class="text-sm text-destructive">
            <T>Couldn't load encryption status.</T>
          </p>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() => void query.refetch()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={!query.isError && state()}>
        {(s) => (
          <>
            <Show when={status() === "working"}>
              <p class="text-sm text-muted-foreground">
                <T>You can keep using Ditto while we encrypt your memories.</T>{" "}
                <Show when={s().unencryptedMemories > 0}>
                  <T>
                    <span>
                      {s().unencryptedMemories.toLocaleString(locale())}
                    </span>{" "}
                    memories remaining.
                  </T>
                </Show>
              </p>
            </Show>
            <Show when={status() === "partial"}>
              <p class="text-sm text-muted-foreground">
                <T>
                  Finish protecting your memories with your existing passphrase.
                </T>
              </p>
            </Show>
            <Show when={status() === "attention"}>
              <p class="text-sm text-destructive">
                <Show
                  when={s().tier === "sealed"}
                  fallback={
                    <T>
                      Encryption needs another try. Enter your passphrase to
                      continue, or contact support if it stops again.
                    </T>
                  }
                >
                  <T>
                    This Memory is sealed. Its owner can restore background
                    access under About encryption.
                  </T>
                </Show>
              </p>
            </Show>
            <Show
              when={
                !props.managedBySovereign &&
                !draft() &&
                status() !== "done" &&
                status() !== "working" &&
                status() !== "decrypting"
              }
            >
              <Show
                when={canStart(s())}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    {s().unifiedEncryptionAvailable ? (
                      enrolBlockedMessage(s().enableBlockedReason ?? "", t)
                    ) : (
                      <T>
                        This preview needs the updated encryption backend.
                        Nothing has been changed.
                      </T>
                    )}
                  </p>
                }
              >
                <Button
                  class="min-h-11 w-full sm:w-auto"
                  onClick={begin}
                  disabled={enable.isPending}
                >
                  {actionLabel()}
                </Button>
              </Show>
            </Show>
            <details class="group text-xs text-muted-foreground">
              <summary class="flex min-h-11 cursor-pointer items-center justify-between gap-2">
                <T>About encryption</T>
                <ChevronDown
                  class="size-4 shrink-0 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <p class="mt-1">
                <T>
                  Protects saved memories and the information used to find them.
                  Ditto can still read them to answer you. This protects against
                  a database leak; it isn't end-to-end encryption.
                </T>
              </p>
              <p class="mt-2">
                <T>
                  Search by meaning still works, but may take longer for large
                  Memories. Keyword search is unavailable. AI providers still
                  receive readable text to answer you.
                </T>
              </p>
              <p class="mt-2">
                <T>
                  This protects the selected Memory, not every copy of your
                  chats or files. Account-wide AI request storage is managed
                  separately.
                </T>
              </p>
              <Show when={(s().notYetProtected ?? []).length > 0}>
                <p class="mt-2 font-medium">
                  <T>Other copies not covered</T>
                </p>
                <ul class="mt-1 list-inside list-disc space-y-1">
                  <For each={s().notYetProtected ?? []}>
                    {(item) => <li>{item}</li>}
                  </For>
                </ul>
              </Show>
              <Show when={s().tier === "sealed" && s().canManage}>
                <p class="mt-2">
                  <T>
                    Restore background access to finish protecting this Memory.
                  </T>
                </p>
                <Button
                  variant="outline"
                  class="mt-2 min-h-11"
                  disabled={unseal.isPending}
                  onClick={() => {
                    const kgID = props.kg()
                    showConfirmationDialog({
                      title: t(msg("Restore background access?")),
                      content: t(
                        msg(
                          "Ditto's background jobs will be able to read this Memory again. Sealing can't be re-enabled from the app."
                        )
                      ),
                      confirmLabel: t(msg("Restore access")),
                      onConfirm: () => unseal.mutate({ kgID }),
                    })
                  }}
                >
                  <T>Restore background access</T>
                </Button>
              </Show>
            </details>
          </>
        )}
      </Show>
      {/* Not nested in the query state: refetch must not discard the only kit. */}
      <Show when={draft()}>
        {(d) => (
          <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <p id={consentID} class="text-sm text-muted-foreground">
              <T>
                Search by meaning still works. Keyword search will be
                unavailable. You can’t remove this extra protection in the app.
              </T>
            </p>
            <Show
              when={d().needsVault}
              fallback={
                <Show
                  when={
                    boundWallet() && !preferPassphrase() ? boundWallet() : null
                  }
                  fallback={
                    <form
                      class="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault()
                        submit(passphrase(), d().kgID)
                      }}
                    >
                      <label
                        class="block text-sm font-medium"
                        for={passphraseID}
                      >
                        <T>Your passphrase</T>
                      </label>
                      <Input
                        id={passphraseID}
                        class="min-h-11 w-full"
                        type="password"
                        autocomplete="current-password"
                        placeholder={t(msg("Enter your passphrase"))}
                        aria-describedby={consentID}
                        value={passphrase()}
                        onInput={(e) => setPassphrase(e.currentTarget.value)}
                        disabled={enable.isPending}
                      />
                      <div class="flex flex-wrap items-center gap-2">
                        <Button
                          type="submit"
                          class="min-h-11 w-full sm:w-auto"
                          disabled={!passphrase() || enable.isPending}
                          aria-busy={enable.isPending ? "true" : "false"}
                        >
                          <T>Add Space protection</T>
                        </Button>
                        <Show when={boundWallet()}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPreferPassphrase(false)}
                          >
                            <T>Sign with TAO wallet instead</T>
                          </Button>
                        </Show>
                      </div>
                    </form>
                  }
                >
                  {(wallet) => (
                    <WalletUnlockPrompt
                      address={wallet().address}
                      cryptoType={wallet().cryptoType}
                      mode={wallet().mode}
                      actionLabel={t(msg("Sign with TAO wallet to encrypt"))}
                      pending={enable.isPending}
                      onProof={(proof) => submitWallet(proof, d().kgID)}
                      onUsePassphrase={() => setPreferPassphrase(true)}
                      testIdPrefix="memory-encryption-wallet"
                    />
                  )}
                </Show>
              }
            >
              <Show
                when={
                  lockedSetupMode() !== null || !walletIdentities.isPending()
                }
                fallback={
                  <div class="h-24 w-full animate-pulse rounded-lg bg-muted/40" />
                }
              >
                <Show
                  when={
                    lockedSetupMode() === "wallet" ||
                    (lockedSetupMode() === null &&
                      hasWalletIdentity() &&
                      !preferPassphrase())
                  }
                  fallback={
                    <div class="space-y-2">
                      <Show
                        when={walletIdentities.isError() && !holdRecovery()}
                      >
                        <div
                          role="alert"
                          data-testid="memory-encryption-wallet-load-error"
                          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
                        >
                          <span>
                            <T>Couldn't check your linked TAO wallets.</T>
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => walletIdentities.refetch()}
                          >
                            <T>Try again</T>
                          </Button>
                        </div>
                      </Show>
                      <VaultSetupCard
                        purpose="memories"
                        onSetupStarted={() => {
                          setLockedSetupMode("passphrase")
                          setHoldRecovery(true)
                        }}
                        onSetupFailed={() => {
                          setLockedSetupMode(null)
                          setHoldRecovery(false)
                          if (props.kg() !== d().kgID) setDraft(null)
                        }}
                        onRecoveryCodeShown={() => {
                          setLockedSetupMode("passphrase")
                          setHoldRecovery(true)
                        }}
                        onCreated={() => invalidate(props.kg())}
                        onCreatedWithPassphrase={(pass) => {
                          setLockedSetupMode(null)
                          setHoldRecovery(false)
                          const kgID = d().kgID
                          // A graph switch invalidates this consent, not the newly saved vault.
                          if (props.kg() !== kgID) {
                            setDraft(null)
                            return
                          }
                          // On failure let the user retry their now-existing vault, without setup.
                          setDraft({ kgID, needsVault: false })
                          submit(pass, kgID)
                        }}
                      />
                      <Show when={hasWalletIdentity() && !holdRecovery()}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="memory-encryption-switch-wallet"
                          onClick={() => setPreferPassphrase(false)}
                        >
                          <T>Use your TAO wallet instead</T>
                        </Button>
                      </Show>
                    </div>
                  }
                >
                  <WalletVaultSetupCard
                    purpose="memories"
                    identities={walletIdentities.identities()}
                    onSetupStarted={() => {
                      setLockedSetupMode("wallet")
                      setHoldRecovery(true)
                    }}
                    onSetupFailed={() => {
                      setLockedSetupMode(null)
                      setHoldRecovery(false)
                      if (props.kg() !== d().kgID) setDraft(null)
                    }}
                    onRecoveryCodeShown={() => {
                      setLockedSetupMode("wallet")
                      setHoldRecovery(true)
                    }}
                    onUsePassphrase={() => setPreferPassphrase(true)}
                    onCreated={() => invalidate(props.kg())}
                    onCreatedWithWallet={(info) => {
                      setLockedSetupMode(null)
                      setHoldRecovery(false)
                      setWalletCreated(info)
                      const kgID = d().kgID
                      if (props.kg() !== kgID) {
                        setDraft(null)
                        return
                      }
                      setDraft({ kgID, needsVault: false })
                    }}
                  />
                </Show>
              </Show>
            </Show>
            <Show when={!holdRecovery()}>
              <Button
                variant="ghost"
                class="min-h-11"
                disabled={enable.isPending}
                onClick={() => {
                  setPassphrase("")
                  setDraft(null)
                }}
              >
                <T>Cancel</T>
              </Button>
            </Show>
          </div>
        )}
      </Show>
    </section>
  )
}
