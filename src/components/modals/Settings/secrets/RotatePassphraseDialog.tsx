import { createEffect, createSignal, on, Show } from "solid-js"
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
import { normalizeRecoveryCode } from "@/api/secretsErrors"
import { useRecoverPassphrase, useRotatePassphrase } from "@/hooks/useSecrets"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

const MIN_PASSPHRASE_LENGTH = 12

interface RotatePassphraseDialogProps {
  open: boolean
  onClose: () => void
}

/**
 * Change the passphrase, either with the current one or with the recovery code.
 *
 * Both routes are in one dialog because they answer the same user question
 * ("I want a different passphrase") and a user who has forgotten theirs should
 * not have to find a separate screen while locked out.
 *
 * Neither route re-encrypts anything: the vault key is re-wrapped under the new
 * passphrase and every secret is untouched. What DOES change is that both
 * revoke every live unlock server-side, since a rotation is what someone does
 * when they think the old passphrase leaked. The copy says so, because
 * otherwise a running job stopping to ask for a passphrase reads as a bug.
 */
export default function RotatePassphraseDialog(
  props: RotatePassphraseDialogProps
) {
  const rotate = useRotatePassphrase()
  const recover = useRecoverPassphrase()

  const [mode, setMode] = createSignal<"passphrase" | "recovery">("passphrase")
  const [current, setCurrent] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal("")
  const [next, setNext] = createSignal("")
  const [confirm, setConfirm] = createSignal("")

  createEffect(
    on(
      () => props.open,
      () => {
        setMode("passphrase")
        setCurrent("")
        setRecoveryCode("")
        setNext("")
        setConfirm("")
      }
    )
  )

  const pending = () => rotate.isPending || recover.isPending
  const tooShort = () =>
    next().length > 0 && next().length < MIN_PASSPHRASE_LENGTH
  const mismatch = () => confirm().length > 0 && confirm() !== next()
  const canSubmit = () =>
    next().length >= MIN_PASSPHRASE_LENGTH &&
    confirm() === next() &&
    (mode() === "passphrase"
      ? current().length > 0
      : recoveryCode().length > 0) &&
    !pending()

  const submit = (e: Event) => {
    e.preventDefault()
    if (!canSubmit()) return
    const done = { onSuccess: () => props.onClose() }
    if (mode() === "passphrase") {
      track("secrets", { action: "rotate_passphrase" })
      rotate.mutate(
        { currentPassphrase: current(), newPassphrase: next() },
        done
      )
    } else {
      track("secrets", { action: "recover_passphrase" })
      recover.mutate(
        {
          recoveryCode: normalizeRecoveryCode(recoveryCode()),
          newPassphrase: next(),
        },
        done
      )
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Change your passphrase</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Your secrets stay exactly as they are. Anything currently unlocked
              will ask again.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div class="flex gap-2" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode() === "passphrase"}
            onClick={() => setMode("passphrase")}
            class={cn(
              "flex-1 rounded-md border px-3 py-2 text-sm transition-colors",
              mode() === "passphrase"
                ? "border-primary bg-primary/5 font-medium"
                : "hover:bg-accent"
            )}
          >
            <T>I know my passphrase</T>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode() === "recovery"}
            onClick={() => setMode("recovery")}
            class={cn(
              "flex-1 rounded-md border px-3 py-2 text-sm transition-colors",
              mode() === "recovery"
                ? "border-primary bg-primary/5 font-medium"
                : "hover:bg-accent"
            )}
          >
            <T>Use my recovery code</T>
          </button>
        </div>

        <form onSubmit={submit} class="space-y-3">
          <Show
            when={mode() === "passphrase"}
            fallback={
              <div class="space-y-1.5">
                <label for="recovery-code" class="text-sm font-medium">
                  <T>Recovery code</T>
                </label>
                {/* Typed from a printed kit, often on a phone: no capitalising,
                    autocorrect or spellcheck (Chrome's enhanced spellcheck
                    sends field text to Google), and no form history. */}
                <Input
                  id="recovery-code"
                  class="font-mono"
                  autocomplete="off"
                  autocapitalize="none"
                  autocorrect="off"
                  spellcheck={false}
                  placeholder="ditto_rec_…"
                  value={recoveryCode()}
                  onInput={(e) => setRecoveryCode(e.currentTarget.value)}
                  disabled={pending()}
                />
              </div>
            }
          >
            <div class="space-y-1.5">
              <label for="current-passphrase" class="text-sm font-medium">
                <T>Current passphrase</T>
              </label>
              <Input
                id="current-passphrase"
                type="password"
                autocomplete="current-password"
                value={current()}
                onInput={(e) => setCurrent(e.currentTarget.value)}
                disabled={pending()}
              />
            </div>
          </Show>

          <div class="space-y-1.5">
            <label for="new-passphrase" class="text-sm font-medium">
              <T>New passphrase</T>
            </label>
            <Input
              id="new-passphrase"
              type="password"
              autocomplete="new-password"
              value={next()}
              onInput={(e) => setNext(e.currentTarget.value)}
              disabled={pending()}
            />
            <Show when={tooShort()}>
              <p class="text-xs text-destructive">
                <T>Use at least 12 characters.</T>
              </p>
            </Show>
          </div>

          <div class="space-y-1.5">
            <label for="confirm-passphrase" class="text-sm font-medium">
              <T>Confirm new passphrase</T>
            </label>
            <Input
              id="confirm-passphrase"
              type="password"
              autocomplete="new-password"
              value={confirm()}
              onInput={(e) => setConfirm(e.currentTarget.value)}
              disabled={pending()}
            />
            <Show when={mismatch()}>
              <p class="text-xs text-destructive">
                <T>Those don't match.</T>
              </p>
            </Show>
          </div>

          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={props.onClose}
              disabled={pending()}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!canSubmit()}>
              <Show when={pending()} fallback={<T>Change passphrase</T>}>
                <T>Changing…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
