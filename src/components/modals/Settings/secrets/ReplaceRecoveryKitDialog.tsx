import { createEffect, createSignal, Show } from "solid-js"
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
import { useAuth } from "@/hooks/useAuth"
import { useReissueRecoveryKit } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { toast } from "@/lib/toast"
import RecoveryKitHandoff from "./RecoveryKitHandoff"
import { useVaultDialogSession } from "./useVaultDialogSession"

interface ReplaceRecoveryKitDialogProps {
  open: boolean
  onClose: () => void
}

/**
 * Discrete action to rotate the vault recovery kit.
 *
 * Requires the current passphrase (never the old recovery code). The server
 * re-wraps only the recovery slot of the DEK, immediately invalidating the
 * previous recovery code while leaving the passphrase, every secret, and every
 * live unlock untouched.
 */
export default function ReplaceRecoveryKitDialog(
  props: ReplaceRecoveryKitDialogProps
) {
  const t = useT()
  const { user } = useAuth()
  const reissue = useReissueRecoveryKit()

  const [passphrase, setPassphrase] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal<string | null>(null)
  const [problem, setProblem] = createSignal<UserFacingError>()

  const clearFields = () => {
    setPassphrase("")
    setRecoveryCode(null)
    setProblem(undefined)
  }

  const dialogSession = useVaultDialogSession({
    open: () => props.open,
    uid: () => user()?.uid,
    onReset: clearFields,
    onOwnerChanged: () => props.onClose(),
    onUnmount: () => {
      setPassphrase("")
      setRecoveryCode(null)
    },
  })

  // While the reissue request is in flight, reloading or closing the tab would
  // discard the one-time response; once shown, RecoveryKitHandoff owns the guard.
  createEffect(
    () => props.open && reissue.isPending,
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

  const lockedOpen = () => reissue.isPending || !!recoveryCode()

  const close = () => {
    dialogSession.bump()
    clearFields()
    props.onClose()
  }

  const submit = (e: Event) => {
    e.preventDefault()
    const currentPassphrase = passphrase()
    if (!currentPassphrase || reissue.isPending) return
    const token = dialogSession.capture()
    setPassphrase("")
    setProblem(undefined)
    track("secrets", { action: "reissue_recovery_kit" })
    void reissue
      .mutate(currentPassphrase)
      .then((res) => {
        if (!dialogSession.isCurrent(token)) {
          toast.warning(
            t(
              msg(
                "Your recovery kit was replaced, but the new code wasn't shown. Replace your recovery kit again from that account to get a new code."
              )
            )
          )
          return
        }
        setRecoveryCode(res.recoveryCode)
      })
      .catch((error: unknown) => {
        if (!dialogSession.isCurrent(token)) return
        setProblem(
          toUserFacingError(error, t, {
            operation: t(msg("Couldn't replace your recovery kit")),
          })
        )
      })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !lockedOpen()) close()
      }}
    >
      <DialogContent
        class="max-h-[90vh] overflow-y-auto sm:max-w-md"
        hideCloseButton={lockedOpen()}
        data-testid="replace-recovery-kit-dialog"
      >
        <Show
          when={recoveryCode()}
          fallback={
            <>
              <DialogHeader>
                <DialogTitle>
                  <T>Replace recovery kit</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Creates a new recovery kit and makes your previous recovery
                    code stop working immediately. Your passphrase, secrets, and
                    active unlocks stay the same.
                  </T>
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={submit} class="space-y-4">
                <div class="space-y-1.5">
                  <label
                    for="replace-kit-passphrase"
                    class="text-sm font-medium"
                  >
                    <T>Vault passphrase</T>
                  </label>
                  <Input
                    id="replace-kit-passphrase"
                    type="password"
                    autocomplete="current-password"
                    autofocus
                    class="min-h-11"
                    placeholder={t(msg("Enter your vault passphrase"))}
                    value={passphrase()}
                    onInput={(e) => setPassphrase(e.currentTarget.value)}
                    disabled={reissue.isPending}
                  />
                </div>

                <Show when={problem()}>
                  {(failure) => (
                    <div
                      role="alert"
                      class="space-y-1 text-sm text-destructive"
                    >
                      <p>{failure().message}</p>
                      <Show when={failure().referenceId}>
                        {(ref) => (
                          <p class="text-xs">
                            {t(msg("Reference: {{ref}}"), { ref: ref() })}
                          </p>
                        )}
                      </Show>
                      <Show when={failure().reportable}>
                        <Button
                          type="button"
                          variant="link"
                          onClick={() => {
                            const captured = failure()
                            close()
                            sendErrorFeedback(
                              captured,
                              t,
                              "Settings > Secrets > Replace recovery kit"
                            )
                          }}
                        >
                          <T>Send feedback</T>
                        </Button>
                      </Show>
                    </div>
                  )}
                </Show>

                <DialogFooter class="gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    onClick={close}
                    disabled={reissue.isPending}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    type="submit"
                    class="min-h-11"
                    disabled={!passphrase() || reissue.isPending}
                    aria-busy={reissue.isPending ? "true" : "false"}
                  >
                    <Show
                      when={reissue.isPending}
                      fallback={<T>Replace recovery kit</T>}
                    >
                      <T>Replacing…</T>
                    </Show>
                  </Button>
                </DialogFooter>
              </form>
            </>
          }
        >
          {(code) => <RecoveryKitHandoff code={code()} onDone={close} />}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
