import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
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
import {
  useRecoverPassphrase,
  useReissueRecoveryKit,
  useRotatePassphrase,
} from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import RecoveryKitHandoff from "./RecoveryKitHandoff"
import RecoveryScanner from "./RecoveryScanner"
import { useVaultDialogSession } from "./useVaultDialogSession"

const MIN_PASSPHRASE_LENGTH = 12

interface RotatePassphraseDialogProps {
  open: boolean
  initialMode?: "passphrase" | "recovery"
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
 *
 * After a recovery-code reset, the used recovery code remains valid so nobody
 * is stranded if the tab closes, and the dialog offers an optional step to
 * replace the recovery kit immediately since that code was just entered on
 * this device.
 */
export default function RotatePassphraseDialog(
  props: RotatePassphraseDialogProps
) {
  const t = useT()
  const { user } = useAuth()
  const rotate = useRotatePassphrase()
  const recover = useRecoverPassphrase()
  const reissue = useReissueRecoveryKit()

  const [step, setStep] = createSignal<
    "form" | "offer-reissue" | "reissued-kit"
  >("form")
  const [mode, setMode] = createSignal<"passphrase" | "recovery">(
    props.initialMode ?? "passphrase"
  )
  const [current, setCurrent] = createSignal("")
  const [recoveryCode, setRecoveryCode] = createSignal("")
  const [next, setNext] = createSignal("")
  const [confirm, setConfirm] = createSignal("")
  const [reissuedCode, setReissuedCode] = createSignal<string | null>(null)
  const [reissueProblem, setReissueProblem] = createSignal<UserFacingError>()
  let recoveredPassphrase = ""

  const clearFields = () => {
    recoveredPassphrase = ""
    setStep("form")
    setMode(props.initialMode ?? "passphrase")
    setCurrent("")
    setRecoveryCode("")
    setNext("")
    setConfirm("")
    setReissuedCode(null)
    setReissueProblem(undefined)
  }

  const dialogSession = useVaultDialogSession({
    open: () => props.open,
    uid: () => user()?.uid,
    onReset: clearFields,
    onOwnerChanged: () => props.onClose(),
    onUnmount: () => {
      recoveredPassphrase = ""
    },
  })

  // Guard the in-flight reissue request; RecoveryKitHandoff owns the guard once shown.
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

  const pending = () =>
    rotate.isPending || recover.isPending || reissue.isPending
  const lockedOpen = () => pending() || step() === "reissued-kit"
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

  const close = () => {
    dialogSession.bump()
    clearFields()
    props.onClose()
  }

  const submit = (e: Event) => {
    e.preventDefault()
    if (!canSubmit()) return
    const token = dialogSession.capture()
    if (mode() === "passphrase") {
      const currentPassphrase = current()
      const newPassphrase = next()
      track("secrets", { action: "rotate_passphrase" })
      void rotate
        .mutate({ currentPassphrase, newPassphrase })
        .then(() => {
          if (dialogSession.isCurrent(token)) close()
        })
        .catch(() => {})
    } else {
      const code = recoveryCode().trim()
      const newPassphrase = next()
      track("secrets", { action: "recover_passphrase" })
      void recover
        .mutate({ recoveryCode: code, newPassphrase })
        .then(() => {
          if (!dialogSession.isCurrent(token)) return
          recoveredPassphrase = newPassphrase
          setRecoveryCode("")
          setNext("")
          setConfirm("")
          setReissueProblem(undefined)
          setStep("offer-reissue")
        })
        .catch(() => {})
    }
  }

  const startReissue = () => {
    if (!recoveredPassphrase || reissue.isPending) return
    const token = dialogSession.capture()
    const passphrase = recoveredPassphrase
    setReissueProblem(undefined)
    track("secrets", { action: "reissue_recovery_kit_after_recovery" })
    void reissue
      .mutate(passphrase)
      .then((res) => {
        if (!dialogSession.isCurrent(token)) {
          recoveredPassphrase = ""
          toast.warning(
            t(
              msg(
                "Your recovery kit was replaced, but the new code wasn't shown. Replace your recovery kit again from that account to get a new code."
              )
            )
          )
          return
        }
        recoveredPassphrase = ""
        setReissuedCode(res.recoveryCode)
        setStep("reissued-kit")
      })
      .catch((error: unknown) => {
        if (!dialogSession.isCurrent(token)) return
        setReissueProblem(
          toUserFacingError(error, t, {
            operation: t(msg("Couldn't replace your recovery kit")),
          })
        )
      })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(o) => {
        if (!o && !lockedOpen()) close()
      }}
    >
      <DialogContent
        class="max-h-[90vh] overflow-y-auto sm:max-w-md"
        hideCloseButton={lockedOpen()}
      >
        <Switch>
          <Match when={step() === "reissued-kit" && reissuedCode()}>
            {(code) => <RecoveryKitHandoff code={code()} onDone={close} />}
          </Match>

          <Match when={step() === "offer-reissue"}>
            <DialogHeader>
              <DialogTitle>
                <T>Replace your recovery kit?</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Your new passphrase is active and existing unlocks are off.
                  Because you entered your recovery code on this device, you can
                  replace your recovery kit now so the old code stops working,
                  or keep your current kit and replace it later in Settings.
                </T>
              </DialogDescription>
            </DialogHeader>

            <Show when={reissueProblem()}>
              {(failure) => (
                <div role="alert" class="space-y-1 text-sm text-destructive">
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
                variant="outline"
                class="min-h-11"
                onClick={close}
                disabled={reissue.isPending}
              >
                <T>Keep current kit</T>
              </Button>
              <Button
                type="button"
                class="min-h-11"
                onClick={startReissue}
                disabled={reissue.isPending}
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
          </Match>

          <Match when={true}>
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
                aria-selected={mode() === "passphrase" ? "true" : "false"}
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
                aria-selected={mode() === "recovery" ? "true" : "false"}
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
                    <label
                      for="recovery-code"
                      class="mb-2 block text-sm font-medium"
                    >
                      <T>Recovery code</T>
                    </label>
                    <Input
                      id="recovery-code"
                      class="font-mono"
                      placeholder="ditto_rec_…"
                      value={recoveryCode()}
                      onInput={(e) => setRecoveryCode(e.currentTarget.value)}
                      disabled={pending()}
                      autocomplete="off"
                      spellcheck={false}
                    />
                    <RecoveryScanner
                      disabled={pending()}
                      onScan={setRecoveryCode}
                    />
                  </div>
                }
              >
                <div class="space-y-1.5">
                  <label
                    for="current-passphrase"
                    class="mb-2 block text-sm font-medium"
                  >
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
                <label
                  for="new-passphrase"
                  class="mb-2 block text-sm font-medium"
                >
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
                <label
                  for="confirm-passphrase"
                  class="mb-2 block text-sm font-medium"
                >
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
