import {
  Check,
  Fingerprint,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import RecoveryKit from "@/components/modals/Settings/secrets/RecoveryKit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import {
  quorumFromStatus,
  useEnrollSovereign,
  useSovereignStatus,
} from "@/hooks/useSovereignMemory"
import { msg, T, useT } from "@/i18n"
import {
  generateRecoveryCode,
  MIN_PASSPHRASE_LENGTH,
} from "@/lib/sovereign/crypto"
import {
  passkeyVaultAvailable,
  setupVaultPasskey,
} from "@/lib/sovereign/passkey"
import type { EnrollResult, PasskeyFactorInput } from "@/lib/sovereign/vault"
import { queryData } from "@/lib/queryData"
import { PasskeyPrfError } from "@/lib/webauthn"
import SovereignRestoreForm from "./SovereignRestoreForm"
import { sovereignErrorMessage } from "./sovereignErrors"

type Step = "intro" | "unlock" | "kit" | "done" | "restore"

/**
 * Sovereign Memory opt-in (DITTO-3566). Used in the setup chat behind the
 * `sovereign_memory` flag and in Settings.
 *
 * 1. Unlock: a passkey (WebAuthn PRF) first, a passphrase as an optional
 *    second factor (required when the passkey has no PRF).
 * 2. Recovery: a 256-bit `ditto_rec_` code rendered on the device into the
 *    one-page Ditto Vault Recovery PDF. Saving it is required.
 * 3. Enroll: keys are generated here, Ditto's own recovery wrap is destroyed,
 *    this device joins the signed roster, and the optional attested enclave
 *    quorum is set up.
 *
 * "Skip for now" leaves the account on Standard Protection.
 */
export default function SovereignVaultSetupCard(props: {
  /** `null` when the account was already on Sovereign Memory. */
  onComplete?: (result: EnrollResult | null) => void
  onSkip?: () => void
  /** Keys for sovereign spaces alone. The rest of the account stays as it is. */
  spacesOnly?: boolean
  /** Called with true while the recovery kit is on screen. */
  onHoldChange?: (holding: boolean) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const status = useSovereignStatus(() => true)
  const enroll = useEnrollSovereign()
  const passphraseId = createUniqueId()
  const savedId = createUniqueId()
  const quorumId = createUniqueId()
  const [step, setStepRaw] = createSignal<Step>(
    // The spaces section has explained it already.
    untrack(() => props.spacesOnly) ? "unlock" : "intro"
  )
  const [passkey, setPasskey] = createSignal<PasskeyFactorInput | null>(null)
  const [passkeyBusy, setPasskeyBusy] = createSignal(false)
  /** This authenticator made a credential without PRF: don't register again. */
  const [prfUnsupported, setPrfUnsupported] = createSignal(false)
  const [passphrase, setPassphrase] = createSignal("")
  const [code, setCode] = createSignal("")
  const [saved, setSaved] = createSignal(false)
  const [quorum, setQuorum] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [mpcWarning, setMpcWarning] = createSignal<string | null>(null)
  let disposed = false
  /** True while `enroll` may still be reading the passkey PRF buffer. */
  let enrolling = false

  const setStep = (next: Step) => {
    setStepRaw(next)
    props.onHoldChange?.(next === "kit")
  }
  const wipe = () => {
    // A pending enrollment still derives its key from this buffer; the
    // enrollment's own settle handler zeroes it.
    if (!enrolling) passkey()?.prfOutput.fill(0)
    setPasskey(null)
    setPassphrase("")
    setCode("")
  }
  onCleanup(() => {
    disposed = true
    wipe()
    // Release the parent's recovery hold if this card goes away mid-kit.
    props.onHoldChange?.(false)
  })

  const statusData = createMemo(() => queryData(status))
  const alreadySovereign = () => statusData()?.enrolled === true
  /** Offered only when the relay has brokers and this build pins an enclave image. */
  const quorumAvailable = createMemo(() => {
    const data = statusData()
    return !props.spacesOnly && !!data && quorumFromStatus(data) !== null
  })
  const passphraseOk = () =>
    passphrase().length === 0 || passphrase().length >= MIN_PASSPHRASE_LENGTH
  const canContinue = () =>
    passphraseOk() && (passkey() !== null || passphrase().length > 0)

  const addPasskey = async () => {
    const uid = user()?.uid
    if (!uid || passkeyBusy()) return
    setPasskeyBusy(true)
    setError(null)
    try {
      const factor = await setupVaultPasskey({
        uid,
        userName: user()?.email ?? "Ditto",
      })
      if (disposed) {
        factor.prfOutput.fill(0)
        return
      }
      setPasskey(factor)
    } catch (err) {
      if (disposed) return
      if (err instanceof PasskeyPrfError && err.code === "prf_unavailable")
        setPrfUnsupported(true)
      setError(sovereignErrorMessage(err, t, t(msg("Couldn't add a passkey"))))
    } finally {
      if (!disposed) setPasskeyBusy(false)
    }
  }

  const toKit = () => {
    if (!canContinue()) return
    setError(null)
    if (!code()) setCode(generateRecoveryCode())
    setStep("kit")
  }

  const finish = () => {
    if (!saved() || enroll.isPending) return
    setError(null)
    const factor = passkey()
    enrolling = true
    enroll
      .mutate({
        recoveryCode: code(),
        passphrase: passphrase() || undefined,
        passkey: factor ?? undefined,
        quorum: quorum() && quorumAvailable(),
        spacesOnly: props.spacesOnly,
      })
      .finally(() => {
        enrolling = false
        // On success the card wipes everything; on failure the user may
        // retry, so the buffer survives unless the card is gone.
        if (disposed) factor?.prfOutput.fill(0)
      })
      .then((result) => {
        if (!disposed) {
          wipe()
          setMpcWarning(
            result.mpcError
              ? sovereignErrorMessage(
                  result.mpcError,
                  t,
                  t(msg("Couldn't turn on 24/7 access"))
                )
              : null
          )
          setStep("done")
        }
        // Report completion even when the card is gone: in Settings the
        // refreshed status swaps it for the enrolled panel before this runs.
        props.onComplete?.(result)
      })
      .catch((err: unknown) => {
        if (disposed) return
        setError(
          sovereignErrorMessage(err, t, t(msg("Couldn't set up your vault")))
        )
      })
  }

  return (
    <div class="space-y-3" data-testid="sovereign-setup">
      <div class="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck class="size-4 shrink-0" aria-hidden="true" />
        <h4 class="m-0 text-sm font-semibold">
          <Show when={props.spacesOnly} fallback={<T>Sovereign Memory</T>}>
            <T>Keys for your sovereign spaces</T>
          </Show>
        </h4>
      </div>

      <Show when={step() === "intro"}>
        <Show
          when={!alreadySovereign()}
          fallback={
            <div class="space-y-2">
              <p class="text-sm text-muted-foreground">
                <T>Sovereign Memory is already on for this account.</T>
              </p>
              <Show when={props.onComplete}>
                <Button
                  type="button"
                  class="min-h-11"
                  onClick={() => props.onComplete?.(null)}
                >
                  <T>Continue</T>
                </Button>
              </Show>
            </div>
          }
        >
          <p class="text-sm text-muted-foreground">
            <T>
              One vault protects your Sovereign memories and new secrets. Your
              passphrase stays on your device. Save the recovery PDF before you
              finish setup. Ditto cannot recover your vault for you. Setting up
              a vault doesn't delete or lock the memories already in your
              account.
            </T>
          </p>
          <p class="text-sm">
            <T>
              Switching turns off automations that use saved secrets. Scheduled
              recipes and watches stop working, and other automation steps may
              wait for a trusted device. Keep a separate copy of every value.
              After setup, use your old Secrets passphrase on this device to
              copy eligible personal items in Secrets. Other items need to be
              entered again or reconnected.
            </T>
          </p>
          <div class="flex flex-wrap gap-2">
            <Show when={status.isError}>
              <p role="alert">
                <T>Couldn't check your memory protection.</T>
              </p>
              <Button
                type="button"
                data-testid="sovereign-status-retry"
                onClick={() => void status.refetch()}
              >
                <T>Try again</T>
              </Button>
            </Show>
            {/* Keys for spaces alone can't become the account's vault yet. */}
            <Show
              when={
                status.isSuccess &&
                statusData()?.enrolled === false &&
                !statusData()?.spacesOnly
              }
            >
              <Button
                type="button"
                class="min-h-11"
                data-testid="sovereign-setup-start"
                onClick={() => setStep("unlock")}
              >
                <T>Set up Sovereign Memory</T>
              </Button>
            </Show>
            <Show when={props.onSkip}>
              <Button
                type="button"
                variant="secondary"
                class="min-h-11"
                data-testid="sovereign-setup-skip"
                onClick={() => props.onSkip?.()}
              >
                <T>Skip for now</T>
              </Button>
            </Show>
          </div>
          <Show when={props.onSkip}>
            <p class="text-xs text-muted-foreground">
              <T>Skipping keeps Standard Protection. You can switch later.</T>
            </p>
          </Show>
        </Show>
        <Button
          type="button"
          variant="link"
          class="h-auto min-h-11 px-0"
          data-testid="sovereign-restore-open"
          onClick={() => setStep("restore")}
        >
          <T>Restore Sovereign Memory</T>
        </Button>
      </Show>

      <Show when={step() === "unlock"}>
        <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
          <Show when={passkeyVaultAvailable()}>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                class="min-h-11"
                data-testid="sovereign-passkey"
                disabled={
                  passkeyBusy() || passkey() !== null || prfUnsupported()
                }
                aria-busy={passkeyBusy() ? "true" : "false"}
                onClick={() => void addPasskey()}
              >
                <Fingerprint class="mr-1.5 size-4" aria-hidden="true" />
                <T>Unlock with a passkey</T>
              </Button>
              <Show when={passkey()}>
                <span
                  class="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-500"
                  data-testid="sovereign-passkey-ready"
                >
                  <Check class="size-4" aria-hidden="true" />
                  <T>Passkey ready</T>
                </span>
              </Show>
            </div>
          </Show>
          <label class="block text-sm font-medium" for={passphraseId}>
            <Show when={passkey()} fallback={<T>Vault passphrase</T>}>
              <T>Backup passphrase (optional)</T>
            </Show>
          </label>
          <Input
            id={passphraseId}
            class="min-h-11 w-full"
            type="password"
            autocomplete="new-password"
            value={passphrase()}
            onInput={(event) => {
              setPassphrase(event.currentTarget.value)
              if (error()) setError(null)
            }}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              At least 12 characters. It's stretched with Argon2id on this
              device and never sent to Ditto.
            </T>
          </p>
          <Show when={error()}>
            {(message) => (
              <p role="alert" class="text-xs text-destructive">
                {message()}
              </p>
            )}
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              type="button"
              class="min-h-11"
              data-testid="sovereign-continue"
              disabled={!canContinue()}
              onClick={toKit}
            >
              <KeyRound class="mr-1.5 size-4" aria-hidden="true" />
              <T>Continue</T>
            </Button>
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              onClick={() => {
                wipe()
                setError(null)
                if (props.spacesOnly) props.onSkip?.()
                else setStep("intro")
              }}
            >
              <T>Back</T>
            </Button>
          </div>
        </div>
      </Show>

      <Show when={step() === "kit" && code()}>
        <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
          <p class="text-sm">
            <T>
              Save your Ditto Vault Recovery PDF. It's the only way back in if
              you lose every device. Ditto can't recover it for you.
            </T>
          </p>
          <RecoveryKit code={code()} />
          <label class="flex min-h-11 items-start gap-2 text-sm" for={savedId}>
            <input
              id={savedId}
              type="checkbox"
              class="mt-1 size-4"
              data-testid="sovereign-kit-saved"
              checked={saved()}
              onChange={(event) => setSaved(event.currentTarget.checked)}
            />
            <span>
              <T>
                I saved my Ditto Vault Recovery PDF somewhere only I can reach.
              </T>
            </span>
          </label>
          <Show when={quorumAvailable()}>
            <label
              class="flex min-h-11 items-start gap-2 text-sm"
              for={quorumId}
            >
              <input
                id={quorumId}
                type="checkbox"
                class="mt-1 size-4"
                data-testid="sovereign-quorum"
                checked={quorum()}
                onChange={(event) => setQuorum(event.currentTarget.checked)}
              />
              <span>
                <T>
                  Keep my memory available 24/7 through hardware-attested
                  confidential memory: a 2-of-3 enclave quorum running the
                  open-source build this app trusts.
                </T>
              </span>
            </label>
          </Show>
          <p class="text-xs text-muted-foreground">
            <Show
              when={props.spacesOnly}
              fallback={
                <T>
                  Turning this on deletes Ditto's own recovery copy of your key
                  and adds this device to your signed device list. Ditto can
                  still read memories already saved in the cloud.
                </T>
              }
            >
              <T>
                These keys open only your sovereign spaces. The rest of your
                account stays as it is.
              </T>
            </Show>
          </p>
          <Show when={error()}>
            {(message) => (
              <p
                role="alert"
                class="text-xs text-destructive"
                data-testid="sovereign-setup-error"
              >
                {message()}
              </p>
            )}
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              type="button"
              class="min-h-11"
              data-testid="sovereign-finish"
              disabled={!saved() || enroll.isPending}
              aria-busy={enroll.isPending ? "true" : "false"}
              onClick={finish}
            >
              <Show when={enroll.isPending}>
                <Loader2
                  class="mr-1.5 size-4 animate-spin"
                  aria-hidden="true"
                />
              </Show>
              <Show
                when={props.spacesOnly}
                fallback={<T>Turn on Sovereign Memory</T>}
              >
                <T>Finish setup</T>
              </Show>
            </Button>
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              disabled={enroll.isPending}
              onClick={() => {
                setSaved(false)
                setError(null)
                setStep("unlock")
              }}
            >
              <T>Back</T>
            </Button>
          </div>
        </div>
      </Show>

      <Show when={step() === "done"}>
        <p
          role="status"
          class="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-500"
          data-testid="sovereign-setup-done"
        >
          <ShieldCheck class="size-4" aria-hidden="true" />
          <T>
            Your vault is ready. Your existing memories are still in the cloud,
            where Ditto can read them. To copy them to your devices, open About
            you.
          </T>
        </p>
        <Show when={mpcWarning()}>
          {(message) => (
            <p role="alert" class="text-xs text-muted-foreground">
              {message()}
            </p>
          )}
        </Show>
      </Show>

      <Show when={step() === "restore"}>
        <SovereignRestoreForm onCancel={() => setStep("intro")} />
      </Show>
    </div>
  )
}
