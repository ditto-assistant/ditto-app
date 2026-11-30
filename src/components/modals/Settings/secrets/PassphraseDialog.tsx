import { createEffect, createSignal, Show } from "solid-js"
import type { KeyringWallet, WalletUnlockProof } from "@/api/secrets"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import WalletUnlockPrompt from "./WalletUnlockPrompt"

interface PassphraseDialogProps {
  open: boolean
  title: string
  /** Why the passphrase is being asked for, in the user's terms. */
  description: string
  confirmLabel?: string
  destructive?: boolean
  pending?: boolean
  wallet?: KeyringWallet | null
  hasPassphrase?: boolean
  onConfirm: (passphrase: string) => void
  onConfirmWallet?: (proof: WalletUnlockProof) => void
  onCancel: () => void
}

/**
 * The single place the vault passphrase is collected.
 *
 * Centralized deliberately. The passphrase is the sudo credential for every
 * credential the user owns, so the rules about handling it should be enforced
 * in one component rather than re-derived at each call site:
 *
 *   - it is held in a signal for exactly as long as the dialog is open, and
 *     cleared on every close, including cancel and successful confirm;
 *   - it is never written to storage, a query cache, or a URL;
 *   - autocomplete is "current-password" so a password manager can fill it,
 *     which is what makes a long passphrase practical to actually use.
 *
 * Callers pass the passphrase straight into the request body and drop it.
 */
export default function PassphraseDialog(props: PassphraseDialogProps) {
  const t = useT()
  const [passphrase, setPassphrase] = createSignal("")

  // Clear on every open/close transition. Leaving the previous value in the
  // signal would mean a second, unrelated action silently reuses a passphrase
  // the user typed for a different one.
  createEffect(
    () => props.open,
    () => {
      setPassphrase("")
    }
  )

  const submit = (e?: Event) => {
    e?.preventDefault()
    const value = passphrase()
    if (!value) return
    props.onConfirm(value)
    setPassphrase("")
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) {
          setPassphrase("")
          props.onCancel()
        }
      }}
    >
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <Show
          when={
            props.wallet &&
            props.hasPassphrase === false &&
            props.onConfirmWallet
              ? props.wallet
              : null
          }
          fallback={
            <form onSubmit={submit} class="space-y-4">
              <Input
                type="password"
                autocomplete="current-password"
                autofocus
                placeholder={t(msg("Secrets passphrase"))}
                aria-label={t(msg("Secrets passphrase"))}
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
                disabled={props.pending}
              />
              <DialogFooter class="gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={props.onCancel}
                  disabled={props.pending}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="submit"
                  variant={props.destructive ? "destructive" : "default"}
                  disabled={!passphrase() || props.pending}
                >
                  <Show
                    when={props.pending}
                    fallback={props.confirmLabel ?? t(msg("Confirm"))}
                  >
                    <T>Working…</T>
                  </Show>
                </Button>
              </DialogFooter>
            </form>
          }
        >
          {(wallet) => (
            <div class="space-y-4">
              <WalletUnlockPrompt
                address={wallet().address}
                cryptoType={wallet().cryptoType}
                mode={wallet().mode}
                actionLabel={
                  props.confirmLabel ?? t(msg("Sign with TAO wallet"))
                }
                pending={props.pending}
                onProof={(proof) => props.onConfirmWallet?.(proof)}
                testIdPrefix="passphrase-dialog-wallet"
              />
              <DialogFooter class="gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={props.onCancel}
                  disabled={props.pending}
                >
                  <T>Cancel</T>
                </Button>
              </DialogFooter>
            </div>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
