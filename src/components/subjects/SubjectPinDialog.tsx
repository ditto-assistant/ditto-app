import { createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { setSubjectLockPIN } from "@/api/subjectPrivacy"
import { useSubjectPrivacy } from "@/hooks/useSubjectPrivacy"
import { toUserFacingError } from "@/lib/errors"
import { getErrorCode } from "@/types/errors"
import { msg, T, useT } from "@/i18n"

const MIN_PIN = 4
const MAX_PIN = 64

/** Sets or changes the PIN used to unlock locked subjects. */
export function SubjectPinDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const t = useT()
  const privacy = useSubjectPrivacy()
  const [current, setCurrent] = createSignal("")
  const [pin, setPin] = createSignal("")
  const [confirm, setConfirm] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const changing = () => Boolean(privacy.state()?.pinSet)

  const reset = () => {
    setCurrent("")
    setPin("")
    setConfirm("")
    setError(null)
  }

  const save = async () => {
    // Whether this is a set or a change depends on the loaded state.
    if (!privacy.state()) return
    const value = pin()
    if (
      value.length < MIN_PIN ||
      value.length > MAX_PIN ||
      value.trim() !== value
    ) {
      setError(
        t(msg("Use 4 to 64 characters, without leading or trailing spaces."))
      )
      return
    }
    if (value !== confirm()) {
      setError(t(msg("The two PINs don't match.")))
      return
    }
    setBusy(true)
    setError(null)
    const res = await setSubjectLockPIN(
      value,
      changing() ? current() : undefined
    )
    setBusy(false)
    if (res.err) {
      const code = getErrorCode(res.err)
      if (code === "subject_lock_pin_wrong") {
        setError(t(msg("Your current PIN didn't match.")))
      } else if (code === "subject_unlock_required") {
        setError(t(msg("Unlock your locked subjects first, then set a PIN.")))
      } else {
        setError(
          toUserFacingError(res.err, t, {
            operation: t(msg("Couldn't save your PIN")),
          }).message
        )
      }
      return
    }
    reset()
    props.onOpenChange(false)
    // The caller may retry a pending lock, which needs the new PIN state.
    await privacy.refresh()
    props.onSaved?.()
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) reset()
        props.onOpenChange(open)
      }}
    >
      <DialogContent class="max-w-md" data-testid="subject-pin-dialog">
        <DialogHeader class="text-left">
          <DialogTitle>
            {changing()
              ? t(msg("Change subject PIN"))
              : t(msg("Set a subject PIN"))}
          </DialogTitle>
          <DialogDescription>
            <T>
              The PIN unlocks locked subjects when a passkey isn't available. It
              never leaves Ditto unhashed.
            </T>
          </DialogDescription>
        </DialogHeader>
        <form
          class="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Show when={changing()}>
            <Input
              type="password"
              autocomplete="off"
              aria-label={t(msg("Current PIN"))}
              placeholder={t(msg("Current PIN"))}
              value={current()}
              onInput={(e) => setCurrent(e.currentTarget.value)}
              class="min-h-11"
            />
          </Show>
          <Input
            type="password"
            inputmode="numeric"
            autocomplete="new-password"
            aria-label={t(msg("New PIN"))}
            placeholder={t(msg("New PIN (4 or more)"))}
            value={pin()}
            onInput={(e) => setPin(e.currentTarget.value)}
            class="min-h-11"
            data-testid="subject-pin-new"
          />
          <Input
            type="password"
            inputmode="numeric"
            autocomplete="new-password"
            aria-label={t(msg("Confirm PIN"))}
            placeholder={t(msg("Confirm PIN"))}
            value={confirm()}
            onInput={(e) => setConfirm(e.currentTarget.value)}
            class="min-h-11"
            data-testid="subject-pin-confirm"
          />
          <Show when={error()}>
            {(message) => (
              <p class="text-sm text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              onClick={() => props.onOpenChange(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              class="min-h-11"
              disabled={busy() || !privacy.state()}
            >
              <T>Save PIN</T>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
