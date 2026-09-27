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
import { useReissueRecoveryKit } from "@/hooks/useSecrets"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import ForgotPassphraseLink from "./ForgotPassphraseLink"
import RecoveryCodeHandoff from "./RecoveryCodeHandoff"

interface ReissueRecoveryKitDialogProps {
  open: boolean
  onClose: () => void
}

/**
 * Replace the recovery kit, for someone who lost theirs or thinks it leaked.
 *
 * Authorised by the current passphrase (a wrong one counts toward the lockout
 * like any other). The old code stops working the moment the server answers,
 * which is why the new one is shown here, immediately, and why the dialog then
 * refuses every dismissal except "Continue" until the user has acknowledged
 * saving it: closing it early would leave them with a dead kit and no copy of
 * the live one. A reload is covered by RecoveryCodeHandoff's beforeunload
 * guard. If they do lose it anyway, the passphrase still works, so they can
 * come back and replace it again.
 */
export default function ReissueRecoveryKitDialog(
  props: ReissueRecoveryKitDialogProps
) {
  const reissue = useReissueRecoveryKit()
  const [passphrase, setPassphrase] = createSignal("")
  const [code, setCode] = createSignal<string | null>(null)

  createEffect(
    on(
      () => props.open,
      () => {
        setPassphrase("")
        setCode(null)
      }
    )
  )

  const codeOnScreen = () => code() !== null
  const close = () => {
    if (codeOnScreen()) return
    setPassphrase("")
    props.onClose()
  }

  const submit = (e: Event) => {
    e.preventDefault()
    const value = passphrase()
    if (!value || reissue.isPending) return
    track("secrets", { action: "reissue_recovery_kit", context: "settings" })
    reissue.mutate(value, {
      onSuccess: (res) => {
        setPassphrase("")
        setCode(res.recoveryCode)
      },
    })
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
        <Show
          when={code()}
          fallback={
            <>
              <DialogHeader>
                <DialogTitle>
                  <T>Replace your recovery kit</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Lost your recovery kit, or worried someone else has seen it?
                    Get a new one. Your old kit stops working immediately. Your
                    passphrase and your secrets stay as they are.
                  </T>
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={submit} class="space-y-3">
                <div class="space-y-1.5">
                  <label
                    for="reissue-current-passphrase"
                    class="text-sm font-medium"
                  >
                    <T>Current passphrase</T>
                  </label>
                  <Input
                    id="reissue-current-passphrase"
                    type="password"
                    autocomplete="current-password"
                    value={passphrase()}
                    onInput={(e) => setPassphrase(e.currentTarget.value)}
                    disabled={reissue.isPending}
                  />
                  <ForgotPassphraseLink context="reissue_recovery_kit" />
                </div>
                <DialogFooter class="gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={close}
                    disabled={reissue.isPending}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    type="submit"
                    disabled={!passphrase() || reissue.isPending}
                    aria-busy={reissue.isPending}
                  >
                    <Show
                      when={reissue.isPending}
                      fallback={<T>Get a new recovery kit</T>}
                    >
                      <T>Making a new kit…</T>
                    </Show>
                  </Button>
                </DialogFooter>
              </form>
            </>
          }
        >
          {(fresh) => (
            <RecoveryCodeHandoff
              code={fresh()}
              title={<T>Save your new recovery kit</T>}
              intro={
                <T>
                  Your old recovery kit no longer works. This new code is shown
                  only once. Download the PDF or store the code in your password
                  manager, then throw the old kit away.
                </T>
              }
              onDone={() => {
                setCode(null)
                close()
              }}
            />
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
