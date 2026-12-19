import { ShieldCheck } from "@/components/shell/AppIcons"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { useSetupVault } from "@/hooks/useSecrets"
import RecoveryKit from "./RecoveryKit"

/** Mirrors the backend's ValidatePassphrase floor. */
const MIN_PASSPHRASE_LENGTH = 12

interface VaultSetupCardProps {
  /** Memory setup uses plain-language copy; the secrets page keeps its own labels. */
  purpose?: "memories"
  onCreated: () => void
  /** Optional one-time continuation; kept only in this mounted card until the kit is saved. */
  onCreatedWithPassphrase?: (passphrase: string) => void
  onSetupStarted?: () => void
  onSetupFailed?: () => void
  /**
   * Fired the moment the recovery code is on screen. A parent that decides
   * whether to render this card from server state (e.g. "is a vault
   * configured?") must keep rendering it until `onCreated`, because the server
   * flips to "configured" before the user has saved the code — unmounting then
   * would throw away the only copy.
   */
  onRecoveryCodeShown?: () => void
}

/**
 * First-time vault setup, and the recovery-code handoff.
 *
 * Ported from `v2` (same path). Differences from `v2`, all deliberate:
 * - the icon comes from lucide-solid, because `main` has no AppIcons;
 * - `mutate` is not given its own `onError`, because useSetupVault already
 *   toasts — passing both showed every failure twice;
 * - `onRecoveryCodeShown`, see above;
 * - a second acknowledgement of what losing both the passphrase and the code
 *   actually costs. "I've saved it" is a claim about the present; this one is
 *   about what happens if that claim turns out to be wrong. It must not
 *   overstate: the keyring keeps a server wrapping of the DEK, so standard-tier
 *   encrypted memories stay readable through Ditto. What is lost is the user's
 *   own ability to unlock the vault — and with it anything sealed in it.
 *
 * The recovery code is shown EXACTLY once — the server keeps only a wrapping
 * made from it, never the code — so if the user navigates away without saving
 * it, a forgotten passphrase means the vault is gone. The UI therefore refuses
 * to move on until they have actively acknowledged it, rather than relying on
 * them reading a paragraph.
 */
export default function VaultSetupCard(props: VaultSetupCardProps) {
  const t = useT()
  const setup = useSetupVault()
  const [passphrase, setPassphrase] = createSignal("")
  const [confirm, setConfirm] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal<string | null>(null)
  const [saved, setSaved] = createSignal(false)
  const [understoodLoss, setUnderstoodLoss] = createSignal(false)
  let disposed = false
  let continuationPassphrase = ""
  onCleanup(() => {
    disposed = true
    continuationPassphrase = ""
  })

  // The code on screen is the only copy that will ever exist. A reload, a
  // closed tab or an accidental back-swipe before "Continue" throws it away
  // with no way to show it again, so ask the browser to confirm first.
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

  const tooShort = () =>
    passphrase().length > 0 && passphrase().length < MIN_PASSPHRASE_LENGTH
  const mismatch = () => confirm().length > 0 && confirm() !== passphrase()
  const canSubmit = () =>
    passphrase().length >= MIN_PASSPHRASE_LENGTH &&
    confirm() === passphrase() &&
    !setup.isPending

  const create = (e: Event) => {
    e.preventDefault()
    if (!canSubmit()) return
    props.onSetupStarted?.()
    const submittedPassphrase = passphrase()
    void setup
      .mutate(submittedPassphrase)
      .then((res) => {
        if (disposed) return
        if (props.onCreatedWithPassphrase)
          continuationPassphrase = submittedPassphrase
        // Clear the passphrase from memory the moment it is no longer needed.
        setPassphrase("")
        setConfirm("")
        setRecoveryCode(res.recoveryCode)
        props.onRecoveryCodeShown?.()
      })
      .catch(() => {
        if (!disposed) props.onSetupFailed?.()
      })
  }

  const copyRecovery = async () => {
    const code = recoveryCode()
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      toast.success(t(msg("Recovery code copied")))
    } catch {
      // Clipboard can be unavailable (insecure context, denied permission).
      // The code is on screen and selectable, so this is not fatal — but say
      // so rather than silently doing nothing.
      toast.error(
        t(msg("Couldn't copy. Select the code and copy it manually."))
      )
    }
  }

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
        >
          <h3 class="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck class="h-5 w-5 text-primary" aria-hidden="true" />
            <Show
              when={props.purpose === "memories"}
              fallback={<T>Create your vault</T>}
            >
              <T>Create your passphrase</T>
            </Show>
          </h3>
          <p class="mt-2 text-sm text-muted-foreground">
            <Show
              when={props.purpose === "memories"}
              fallback={
                <T>
                  Choose a unique passphrase for Secrets. Use a different one
                  from your Ditto password and any device-only vault passphrase.
                  You'll get a recovery kit next.
                </T>
              }
            >
              <T>
                Save it in your password manager. You'll get a recovery kit
                next.
              </T>
            </Show>
          </p>
          <form onSubmit={create} class="mt-5 space-y-3">
            <div>
              <Input
                type="password"
                autocomplete="new-password"
                class="min-h-11"
                placeholder={t(msg("Choose a passphrase"))}
                aria-label={t(msg("Choose a passphrase"))}
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
                disabled={setup.isPending}
              />
              <Show when={tooShort()}>
                <p class="mt-1 text-xs text-destructive">
                  <T>Use at least 12 characters.</T>
                </p>
              </Show>
            </div>
            <div>
              <Input
                type="password"
                autocomplete="new-password"
                class="min-h-11"
                placeholder={t(msg("Confirm passphrase"))}
                aria-label={t(msg("Confirm passphrase"))}
                value={confirm()}
                onInput={(e) => setConfirm(e.currentTarget.value)}
                disabled={setup.isPending}
              />
              <Show when={mismatch()}>
                <p class="mt-1 text-xs text-destructive">
                  <T>Those don't match.</T>
                </p>
              </Show>
            </div>
            <Button
              type="submit"
              class="min-h-11 w-full"
              disabled={!canSubmit()}
              aria-busy={setup.isPending ? "true" : "false"}
            >
              <Show
                when={props.purpose === "memories"}
                fallback={<T>Create vault</T>}
              >
                <T>Continue</T>
              </Show>
            </Button>
          </form>
          <p class="mt-3 text-xs text-muted-foreground">
            <T>
              If you forget this passphrase, only the recovery code shown next
              can get your secrets back.
            </T>
          </p>
        </div>
      }
    >
      {(code) => (
        <div class="mx-auto max-w-lg rounded-lg border border-[var(--status-warning,theme(colors.amber.500))] bg-card p-6">
          {/* The form (and its focused submit button) is replaced by this
              card, so focus would fall to <body> and a screen reader would
              announce nothing. Land it on the heading instead. */}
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
              your password manager. It contains a QR code and readable backup
              text so you can recover your vault if you forget your passphrase.
            </T>
          </p>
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
                I understand that if I lose both my passphrase and this recovery
                code, I can't unlock my vault again. Encrypted memories stay
                readable in Ditto, but anything I sealed in my vault is gone for
                good.
              </T>
            </span>
          </label>
          <Button
            class="mt-4 w-full"
            disabled={!saved() || !understoodLoss()}
            onClick={() => {
              const pass = continuationPassphrase
              continuationPassphrase = ""
              setRecoveryCode(null)
              props.onCreatedWithPassphrase?.(pass)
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
