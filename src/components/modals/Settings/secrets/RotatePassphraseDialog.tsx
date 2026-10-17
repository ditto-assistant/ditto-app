import { createEffect, createSignal, Match, on, Show, Switch } from "solid-js"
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
import {
  useRecoverPassphrase,
  useReissueRecoveryKit,
  useRotatePassphrase,
} from "@/hooks/useSecrets"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import RecoveryCodeHandoff from "./RecoveryCodeHandoff"

const MIN_PASSPHRASE_LENGTH = 12

interface RotatePassphraseDialogProps {
  open: boolean
  onClose: () => void
  /**
   * Which route the dialog opens on. "recovery" is what every "Forgot
   * passphrase?" link asks for: someone who has just discovered they cannot
   * remember it should land on the code field, not on a "current passphrase"
   * box they cannot fill.
   */
  initialMode?: "passphrase" | "recovery"
}

/**
 * After a recovery-code reset: "offer" asks whether to replace the kit (the
 * code was just typed into this device), "code" shows the replacement.
 */
type AfterRecovery = "offer" | "code"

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
 *
 * A successful RECOVERY does not close the dialog. It offers to replace the
 * recovery kit, since the code was just typed into a device, using the new
 * passphrase the user typed a moment ago (held here, never persisted, cleared
 * on close) so they are not asked for it again. The backend deliberately does
 * not rotate the kit as part of the reset: a lost response would otherwise
 * leave the user without the kit they know about. While the replacement code
 * is on screen the dialog cannot be dismissed.
 */
export default function RotatePassphraseDialog(
  props: RotatePassphraseDialogProps
) {
  const rotate = useRotatePassphrase()
  const recover = useRecoverPassphrase()
  const reissue = useReissueRecoveryKit()

  const [mode, setMode] = createSignal<"passphrase" | "recovery">(
    props.initialMode ?? "passphrase"
  )
  const [after, setAfter] = createSignal<AfterRecovery | null>(null)
  // The passphrase just set by a recovery, kept only to authorise the kit
  // replacement offered next.
  const [recoveredPassphrase, setRecoveredPassphrase] = createSignal("")
  const [newCode, setNewCode] = createSignal<string | null>(null)
  const [current, setCurrent] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal("")
  const [next, setNext] = createSignal("")
  const [confirm, setConfirm] = createSignal("")

  createEffect(
    on(
      () => props.open,
      () => {
        setMode(props.initialMode ?? "passphrase")
        setCurrent("")
        setRecoveryCode("")
        setNext("")
        setConfirm("")
        setAfter(null)
        setRecoveredPassphrase("")
        setNewCode(null)
      }
    )
  )

  const codeOnScreen = () => newCode() !== null
  const close = () => {
    // The only copy of a fresh code must not be dismissed by a stray Escape,
    // an outside click or the close button; "Continue" is the way out.
    if (codeOnScreen()) return
    setRecoveredPassphrase("")
    props.onClose()
  }

  const replaceKit = () => {
    const passphrase = recoveredPassphrase()
    if (!passphrase || reissue.isPending) return
    track("secrets", {
      action: "reissue_recovery_kit",
      context: "after_recovery",
    })
    reissue.mutate(passphrase, {
      onSuccess: (res) => {
        setRecoveredPassphrase("")
        setNewCode(res.recoveryCode)
        setAfter("code")
      },
    })
  }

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
      const newPassphrase = next()
      recover.mutate(
        {
          recoveryCode: normalizeRecoveryCode(recoveryCode()),
          newPassphrase,
        },
        {
          onSuccess: () => {
            setRecoveryCode("")
            setNext("")
            setConfirm("")
            setRecoveredPassphrase(newPassphrase)
            setAfter("offer")
          },
        }
      )
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        hideCloseButton={codeOnScreen()}
        onEscapeKeyDown={(e: KeyboardEvent) => {
          if (codeOnScreen()) e.preventDefault()
        }}
        onInteractOutside={(e: Event) => {
          if (codeOnScreen()) e.preventDefault()
        }}
      >
        <Switch>
          <Match when={after() === "code" && newCode()}>
            {(code) => (
              <RecoveryCodeHandoff
                code={code()}
                title={<T>Save your new recovery kit</T>}
                intro={
                  <T>
                    Your old recovery kit no longer works. This new code is
                    shown only once. Download the PDF or store the code in your
                    password manager, then throw the old kit away.
                  </T>
                }
                onDone={() => {
                  setNewCode(null)
                  close()
                }}
              />
            )}
          </Match>
          <Match when={after() === "offer"}>
            <DialogHeader>
              <DialogTitle>
                <T>Passphrase reset</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Your recovery kit still works. You just typed its code on this
                  device, so it's safest to replace it with a new one now. The
                  old kit stops working as soon as you do.
                </T>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter class="gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={close}
                disabled={reissue.isPending}
              >
                <T>Keep my current kit</T>
              </Button>
              <Button
                type="button"
                onClick={replaceKit}
                disabled={reissue.isPending}
                aria-busy={reissue.isPending}
              >
                <Show
                  when={reissue.isPending}
                  fallback={<T>Replace my recovery kit</T>}
                >
                  <T>Making a new kit…</T>
                </Show>
              </Button>
            </DialogFooter>
          </Match>
          <Match when={after() === null}>
            <DialogHeader>
              <DialogTitle>
                <T>Change your passphrase</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Your secrets stay exactly as they are. Anything currently
                  unlocked will ask again.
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
                  <button
                    type="button"
                    class="min-h-11 text-sm text-primary underline-offset-4 hover:underline focus-visible:underline"
                    onClick={() => setMode("recovery")}
                  >
                    <T>Forgot your passphrase? Use your recovery kit</T>
                  </button>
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
                  onClick={close}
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
          </Match>
        </Switch>
      </DialogContent>
    </Dialog>
  )
}
