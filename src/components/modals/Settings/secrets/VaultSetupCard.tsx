import { ShieldCheck } from "lucide-solid"
import { createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { useSetupVault } from "@/hooks/useSecrets"
import RecoveryCodeHandoff from "./RecoveryCodeHandoff"

/** Mirrors the backend's ValidatePassphrase floor. */
const MIN_PASSPHRASE_LENGTH = 12

interface VaultSetupCardProps {
  onCreated: () => void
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
 * - the icon comes from lucide-solid, because `main` has no V2AppIcons;
 * - `mutate` is not given its own `onError`, because useSetupVault already
 *   toasts — passing both showed every failure twice;
 * - `onRecoveryCodeShown`, see above;
 * - the code screen is RecoveryCodeHandoff, shared with "replace my recovery
 *   kit" — see it for the acknowledgements and the dismissal guards.
 */
export default function VaultSetupCard(props: VaultSetupCardProps) {
  const t = useT()
  const setup = useSetupVault()
  const [passphrase, setPassphrase] = createSignal("")
  const [confirm, setConfirm] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal<string | null>(null)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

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
    setup.mutate(passphrase(), {
      onSuccess: (res) => {
        if (disposed) return
        // Clear the passphrase from memory the moment it is no longer needed.
        setPassphrase("")
        setConfirm("")
        setRecoveryCode(res.recoveryCode)
        props.onRecoveryCodeShown?.()
      },
    })
  }

  return (
    <Show
      when={recoveryCode()}
      fallback={
        <div class="mx-auto max-w-lg rounded-lg border bg-card p-6">
          <h3 class="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck class="h-5 w-5 text-primary" aria-hidden="true" />
            <T>Set up your secrets vault</T>
          </h3>
          <p class="mt-2 text-sm text-muted-foreground">
            <T>
              Choose a separate passphrase for your vault. Save it in your
              password manager. You'll also get a recovery kit in case you
              forget it.
            </T>
          </p>
          <form onSubmit={create} class="mt-5 space-y-3">
            <div>
              <Input
                type="password"
                autocomplete="new-password"
                placeholder={t(msg("Choose a passphrase"))}
                aria-label={t(msg("Choose a passphrase"))}
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
                disabled={setup.isPending}
              />
              <Show when={tooShort()}>
                {/* Not "there's no attempt limit": wrong guesses now lock the
                    vault for a while. Length is what still matters against
                    someone holding a copy of the database, where no lock
                    applies. */}
                <p class="mt-1 text-xs text-destructive">
                  <T>
                    Use at least 12 characters. A few unrelated words work well,
                    and a longer passphrase is much harder to guess.
                  </T>
                </p>
              </Show>
            </div>
            <div>
              <Input
                type="password"
                autocomplete="new-password"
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
              class="w-full"
              disabled={!canSubmit()}
              aria-busy={setup.isPending}
            >
              <T>Create vault</T>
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
          <RecoveryCodeHandoff
            code={code()}
            title={<T>Save your recovery kit</T>}
            intro={
              <T>
                This is shown only once. Download the PDF to print or store in
                your password manager. It contains a QR code and readable backup
                text so you can recover your vault if you forget your
                passphrase.
              </T>
            }
            onDone={() => {
              setRecoveryCode(null)
              props.onCreated()
            }}
          />
        </div>
      )}
    </Show>
  )
}
