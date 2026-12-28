import { Lock, ShieldCheck } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
} from "solid-js"
import { FLAG_SOVEREIGN_MEMORY } from "@/api/features"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { memoryEncryptionErrorMessage } from "@/api/memoryEncryptionErrors"
import type { WalletUnlockProof } from "@/api/secrets"
import { memoryEncryptionStatus } from "@/components/modals/Settings/GraphEncryptionPanel"
import VaultSetupCard from "@/components/modals/Settings/secrets/VaultSetupCard"
import WalletUnlockPrompt from "@/components/modals/Settings/secrets/WalletUnlockPrompt"
import WalletVaultSetupCard, {
  type WalletVaultCreatedInfo,
} from "@/components/modals/Settings/secrets/WalletVaultSetupCard"
import SovereignVaultSetupCard from "@/components/sovereign/SovereignVaultSetupCard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useBittensorSignInIdentities } from "@/hooks/useBittensorSignIn"
import { useFeature } from "@/hooks/useFeatures"
import { useInboxFirstSetup } from "./setupVariant"
import {
  useEnableGraphEncryption,
  useGraphEncryption,
  useInvalidateGraphEncryption,
} from "@/hooks/useMemoryEncryption"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import {
  useConversationalOnboarding,
  useSetupSteps,
} from "./conversationalOnboardingState"
import { reportSetupWrite } from "./reportSetupWrite"

/**
 * Optional memory encryption setup card in Ditto's chat (DITTO-2779):
 * rendered for `ditto_card` parts of kind `encryption_setup`.
 *
 * Lets a new account set up passphrase-backed memory encryption right in the
 * setup chat (reusing VaultSetupCard for the passphrase + one-time recovery
 * kit, then enabling encryption on `user_memories_<uid>`) or click "Skip for
 * now". Either answer records the `encryption` step, which completes setup.
 *
 * Never unmounts while the one-time recovery kit is on screen (`holdRecovery`).
 */
export default function EncryptionSetupCard() {
  const t = useT()
  const { user } = useAuth()
  const phase = useConversationalOnboarding()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  const inboxFirst = useInboxFirstSetup()
  // DITTO-3566: with the flag on, the card offers Sovereign Memory (client-held
  // keys) instead of Standard Protection setup. "Skip for now" still records a
  // skip and leaves Standard Protection as it is.
  const sovereignMemory = useFeature(FLAG_SOVEREIGN_MEMORY)
  const [started, setStarted] = createSignal(false)
  const [passphrase, setPassphrase] = createSignal("")
  const [enableError, setEnableError] = createSignal<string | null>(null)
  const [holdRecovery, setHoldRecovery] = createSignal(false)
  const [needsVaultOverride, setNeedsVaultOverride] = createSignal<
    boolean | null
  >(null)
  const [preferPassphrase, setPreferPassphrase] = createSignal(false)
  const [lockedSetupMode, setLockedSetupMode] = createSignal<
    "wallet" | "passphrase" | null
  >(null)
  const [walletCreated, setWalletCreated] =
    createSignal<WalletVaultCreatedInfo | null>(null)
  const passphraseId = createUniqueId()
  const headingId = createUniqueId()
  let disposed = false
  let manualAnswer: "completed" | "skipped" | null = null
  let manualInFlight = false
  let autoSettlePromise: Promise<unknown> | null = null
  onCleanup(() => {
    disposed = true
    setPassphrase("")
    setLockedSetupMode(null)
  })

  const kgID = createMemo(() => {
    const uid = user()?.uid
    return uid ? `user_memories_${uid}` : ""
  })
  const open = () =>
    holdRecovery() ||
    (inboxFirst() && phase() === "agreed" && steps().encryption === undefined)

  const query = useGraphEncryption(() => (open() ? kgID() : ""))
  const walletIdentities = useBittensorSignInIdentities(open)
  const enable = useEnableGraphEncryption()
  const invalidate = useInvalidateGraphEncryption()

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
  const needsVault = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    s.enableBlockedReason === "vault_not_configured"
  const canStart = (s: GraphEncryption) =>
    s.unifiedEncryptionAvailable === true &&
    (s.canEnableEncryption === true || needsVault(s))

  const sendStep = (resolution: "completed" | "skipped") => {
    const uid = user()?.uid
    if (!uid) return Promise.resolve()
    const body = { steps: { encryption: resolution } }
    const promise = patch.mutate(body)
    reportSetupWrite(
      promise,
      body,
      t,
      {
        operation: t(msg("Couldn't save your answer")),
        where: "Setup chat › Memory encryption",
      },
      { uid, current: () => user()?.uid }
    )
    return promise
  }

  const recordStep = (
    resolution: "completed" | "skipped",
    source: "manual" | "auto" = "manual"
  ) => {
    if (source === "auto") {
      if (manualAnswer !== null) return
      const pending = sendStep(resolution)
      autoSettlePromise = pending
      void pending
        .catch(() => undefined)
        .finally(() => {
          if (autoSettlePromise === pending) autoSettlePromise = null
        })
      return
    }
    if (manualInFlight) return
    manualInFlight = true
    manualAnswer = resolution
    const runManual = () => {
      const pending = sendStep(resolution)
      void pending
        .catch(() => undefined)
        .finally(() => {
          manualInFlight = false
        })
    }
    if (autoSettlePromise) {
      const waitFor = autoSettlePromise
      void waitFor
        .catch(() => undefined)
        .finally(() => {
          if (!disposed && manualAnswer === resolution) {
            runManual()
          } else {
            manualInFlight = false
          }
        })
      return
    }
    runManual()
  }

  // If encryption is already on or unavailable for this account, settle the
  // step automatically so setup never stalls on a card that cannot be answered.
  let autoSettled = false
  createEffect(
    () => {
      if (
        !open() ||
        holdRecovery() ||
        started() ||
        enable.isPending ||
        autoSettled ||
        manualAnswer !== null ||
        !query.isSuccess
      )
        return null
      const s = state()
      if (!s) return null
      const st = memoryEncryptionStatus(s)
      if (st === "done" || st === "working") return "completed" as const
      // Sovereign setup does not depend on the server vault, so an account
      // that cannot start Standard Protection may still choose it.
      if (!canStart(s)) return sovereignMemory() ? null : ("skipped" as const)
      return null
    },
    (resolution) => {
      if (!resolution || autoSettled || manualAnswer !== null) return
      autoSettled = true
      recordStep(resolution, "auto")
    }
  )

  const enableWithPassphrase = (pass: string, targetKgID: string) => {
    if (disposed || enable.isPending) return
    if (!pass || !targetKgID) {
      setEnableError(
        t(msg("Couldn't enable memory encryption right now. Please try again."))
      )
      return
    }
    setEnableError(null)
    enable
      .mutate({ kgID: targetKgID, passphrase: pass })
      .then(() => {
        if (disposed) return
        invalidate(targetKgID)
        setPassphrase("")
        setEnableError(null)
        setHoldRecovery(false)
        setStarted(false)
        recordStep("completed", "manual")
      })
      .catch((err) => {
        // Keep the form and entered passphrase available for retry, and show
        // safe contract-mapped feedback explaining why enabling failed without
        // exposing raw transport or backend error messages.
        if (disposed) return
        setNeedsVaultOverride(false)
        setEnableError(memoryEncryptionErrorMessage(err, t))
      })
  }

  const enableWithWalletProof = async (
    walletProof: WalletUnlockProof,
    targetKgID: string
  ) => {
    if (disposed || enable.isPending) return
    if (!targetKgID) {
      setEnableError(
        t(msg("Couldn't enable memory encryption right now. Please try again."))
      )
      return
    }
    setEnableError(null)
    try {
      await enable.mutate({ kgID: targetKgID, walletProof })
      if (disposed) return
      invalidate(targetKgID)
      setPassphrase("")
      setEnableError(null)
      setHoldRecovery(false)
      setStarted(false)
      recordStep("completed", "manual")
    } catch (err) {
      if (disposed) return
      setNeedsVaultOverride(false)
      setEnableError(memoryEncryptionErrorMessage(err, t))
    }
  }

  const showVaultSetup = () => {
    const override = needsVaultOverride()
    if (override !== null) return override
    const s = state()
    return s ? needsVault(s) : true
  }

  return (
    <Show when={open()}>
      <section
        aria-labelledby={headingId}
        class="mt-3 space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-chat-inline-card
        data-testid="encryption-setup-card"
      >
        <div class="flex items-center gap-2 text-sm font-semibold">
          <Lock class="size-4 shrink-0" aria-hidden="true" />
          <h3 id={headingId} class="m-0 text-sm font-semibold">
            <T>Protect your memories</T>
          </h3>
        </div>

        <Show when={sovereignMemory() && !started()}>
          <SovereignVaultSetupCard
            onHoldChange={setHoldRecovery}
            onComplete={() => {
              setHoldRecovery(false)
              recordStep("completed", "manual")
            }}
            onSkip={() => recordStep("skipped", "manual")}
          />
        </Show>

        <Show when={!sovereignMemory() && !started()}>
          <p class="text-sm text-muted-foreground">
            <Show
              when={hasWalletIdentity() || boundWallet()}
              fallback={
                <T>
                  Keep your saved memories encrypted with a passphrase only you
                  know. You'll also get a one-time recovery kit. You can skip
                  this for now and turn it on anytime in Settings.
                </T>
              }
            >
              <T>
                Keep your saved memories encrypted with your TAO wallet or a
                passphrase. You'll also get a one-time recovery kit. You can
                skip this for now and turn it on anytime in Settings.
              </T>
            </Show>
          </p>
          <Show when={query.isError}>
            <div role="alert" class="flex flex-wrap items-center gap-2">
              <p class="text-xs text-destructive">
                <T>Couldn't check encryption status.</T>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                <T>Try again</T>
              </Button>
            </div>
          </Show>
          <div
            class="flex flex-wrap gap-2"
            data-testid="setup-encryption-actions"
          >
            <Show when={!query.isError}>
              <Button
                type="button"
                data-testid="setup-encryption-start"
                disabled={query.isPending || enable.isPending}
                onClick={() => {
                  const s = state()
                  if (s) setNeedsVaultOverride(needsVault(s))
                  setStarted(true)
                }}
              >
                <ShieldCheck class="mr-1.5 size-4" aria-hidden="true" />
                <T>Set up encryption</T>
              </Button>
            </Show>
            <Button
              type="button"
              variant="secondary"
              data-testid="setup-encryption-skip"
              disabled={enable.isPending}
              onClick={() => recordStep("skipped")}
            >
              <T>Skip for now</T>
            </Button>
          </div>
        </Show>

        <Show when={started()}>
          <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <p class="text-xs text-muted-foreground">
              <T>
                Search by meaning still works. Keyword search will be
                unavailable. Once encryption is on, it can't be turned off.
              </T>
            </p>
            <Show
              when={showVaultSetup()}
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
                        enableWithPassphrase(passphrase(), kgID())
                      }}
                    >
                      <label
                        class="block text-sm font-medium"
                        for={passphraseId}
                      >
                        <T>Your passphrase</T>
                      </label>
                      <Input
                        id={passphraseId}
                        class="min-h-11 w-full"
                        type="password"
                        autocomplete="new-password"
                        placeholder={t(msg("Enter your passphrase"))}
                        value={passphrase()}
                        onInput={(e) => {
                          setPassphrase(e.currentTarget.value)
                          if (enableError()) setEnableError(null)
                        }}
                        disabled={enable.isPending}
                      />
                      <Show when={enableError()}>
                        {(message) => (
                          <p
                            role="alert"
                            data-testid="setup-encryption-enable-error"
                            class="text-xs text-destructive"
                          >
                            {message()}
                          </p>
                        )}
                      </Show>
                      <div class="flex flex-wrap items-center gap-2">
                        <Button
                          type="submit"
                          class="min-h-11 w-full sm:w-auto"
                          disabled={!passphrase() || enable.isPending}
                          aria-busy={enable.isPending ? "true" : "false"}
                        >
                          <T>Encrypt my memories</T>
                        </Button>
                        <Show when={boundWallet()}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEnableError(null)
                              setPreferPassphrase(false)
                            }}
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
                      error={enableError()}
                      onError={(msgText) => setEnableError(msgText)}
                      onProof={(proof) => enableWithWalletProof(proof, kgID())}
                      onUsePassphrase={() => {
                        setEnableError(null)
                        setPreferPassphrase(true)
                      }}
                      testIdPrefix="setup-encryption-wallet"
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
                          data-testid="setup-encryption-wallet-load-error"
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
                        }}
                        onRecoveryCodeShown={() => {
                          setLockedSetupMode("passphrase")
                          setHoldRecovery(true)
                        }}
                        onCreated={() => {
                          const target = kgID()
                          if (target) invalidate(target)
                        }}
                        onCreatedWithPassphrase={(pass) => {
                          const target = kgID()
                          setPassphrase(pass)
                          setLockedSetupMode(null)
                          setHoldRecovery(false)
                          setNeedsVaultOverride(false)
                          enableWithPassphrase(pass, target)
                        }}
                      />
                      <Show when={hasWalletIdentity() && !holdRecovery()}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="setup-encryption-switch-wallet"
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
                    }}
                    onRecoveryCodeShown={() => {
                      setLockedSetupMode("wallet")
                      setHoldRecovery(true)
                    }}
                    onUsePassphrase={() => setPreferPassphrase(true)}
                    onCreated={() => {
                      const target = kgID()
                      if (target) invalidate(target)
                    }}
                    onCreatedWithWallet={(info) => {
                      setWalletCreated(info)
                      setLockedSetupMode(null)
                      setHoldRecovery(false)
                      setNeedsVaultOverride(false)
                    }}
                  />
                </Show>
              </Show>
            </Show>
            <Show when={!holdRecovery()}>
              <div class="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  class="min-h-11"
                  disabled={enable.isPending}
                  onClick={() => {
                    setPassphrase("")
                    setEnableError(null)
                    setLockedSetupMode(null)
                    setStarted(false)
                  }}
                >
                  <T>Back</T>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  class="min-h-11"
                  disabled={enable.isPending}
                  onClick={() => {
                    setPassphrase("")
                    setEnableError(null)
                    setLockedSetupMode(null)
                    setStarted(false)
                    recordStep("skipped", "manual")
                  }}
                >
                  <T>Skip for now</T>
                </Button>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={status() === "done" && !holdRecovery()}>
          <p class="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-500">
            <ShieldCheck class="size-4" aria-hidden="true" />
            <T>Encrypted</T>
          </p>
        </Show>
      </section>
    </Show>
  )
}
