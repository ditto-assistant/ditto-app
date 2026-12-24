import { createSignal, Show } from "solid-js"
import { Lock } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  unlockSubjectsWithPasskey,
  unlockSubjectsWithPIN,
  unlockSubjectsWithReauth,
} from "@/api/subjectPrivacy"
import { useSubjectPrivacy } from "@/hooks/useSubjectPrivacy"
import { isNativePlatform } from "@/lib/platform"
import { isWebAuthnSupported } from "@/lib/webauthn"
import { toUserFacingError } from "@/lib/errors"
import { getErrorCode } from "@/types/errors"
import { msg, T, useT } from "@/i18n"

/**
 * Unlocks the viewer's locked memory subjects for a few minutes. A passkey
 * (Face ID, Touch ID, Windows Hello, a phone or a security key) comes first;
 * the PIN is the fallback; a fresh sign-in recovers a forgotten PIN.
 */
export function SubjectUnlockDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onUnlocked?: () => void
}) {
  const t = useT()
  const privacy = useSubjectPrivacy()
  const [pin, setPin] = createSignal("")
  const [busy, setBusy] = createSignal<"passkey" | "pin" | "reauth" | null>(
    null
  )
  const [error, setError] = createSignal<string | null>(null)

  const passkeyAvailable = () =>
    !isNativePlatform() &&
    isWebAuthnSupported() &&
    (privacy.state()?.passkeyCount ?? 0) > 0
  const pinAvailable = () => Boolean(privacy.state()?.pinSet)

  const finish = (grant: { token: string; expiresAt: string }) => {
    if (!privacy.acceptGrant(grant)) {
      setError(
        t(
          msg(
            "Couldn't start the unlock session. Check your device clock and try again."
          )
        )
      )
      return
    }
    setPin("")
    setError(null)
    props.onOpenChange(false)
    props.onUnlocked?.()
  }

  const describe = (err: unknown): string => {
    switch (getErrorCode(err)) {
      case "subject_lock_pin_wrong":
        return t(msg("That PIN didn't match."))
      case "subject_lock_pin_throttled":
        return t(
          msg("Too many wrong PINs. Wait a little, or use your passkey.")
        )
      case "subject_lock_reauth_required":
        return t(
          msg(
            "Sign out and sign back in, then unlock within five minutes to reset access."
          )
        )
      case "passkey_origin_rejected":
        return t(msg("Passkeys can't be used here. Use your PIN instead."))
    }
    if (
      err instanceof Error &&
      (err.name === "AbortError" || err.name === "NotAllowedError")
    ) {
      return t(msg("Passkey unlock was cancelled."))
    }
    return toUserFacingError(err, t, {
      operation: t(msg("Couldn't unlock your subjects")),
    }).message
  }

  const run = async (
    kind: "passkey" | "pin" | "reauth",
    action: () => Promise<{
      ok?: { token: string; expiresAt: string }
      err?: unknown
    }>
  ) => {
    setBusy(kind)
    setError(null)
    try {
      const res = await action()
      if (res.ok) finish(res.ok)
      else setError(describe(res.err))
    } catch (err) {
      setError(describe(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md" data-testid="subject-unlock-dialog">
        <DialogHeader class="text-left">
          <div class="mb-2 flex h-11 w-11 items-center justify-center rounded-2xl border bg-muted/40">
            <Lock size={20} aria-hidden="true" />
          </div>
          <DialogTitle>
            <T>Unlock locked subjects</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Locked subjects stay out of your memories until you unlock them.
              They lock again after 15 minutes or when you leave the app.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <Show when={passkeyAvailable()}>
            <Button
              type="button"
              class="min-h-11 w-full"
              disabled={busy() !== null}
              onClick={() => void run("passkey", unlockSubjectsWithPasskey)}
              data-testid="subject-unlock-passkey"
            >
              <Show
                when={busy() === "passkey"}
                fallback={<T>Unlock with passkey</T>}
              >
                <T>Waiting for your passkey…</T>
              </Show>
            </Button>
          </Show>

          <Show when={pinAvailable()}>
            <form
              class="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const value = pin()
                if (value) void run("pin", () => unlockSubjectsWithPIN(value))
              }}
            >
              <Input
                type="password"
                inputmode="numeric"
                autocomplete="off"
                aria-label={t(msg("PIN"))}
                placeholder={t(msg("Enter your PIN"))}
                value={pin()}
                onInput={(e) => setPin(e.currentTarget.value)}
                class="min-h-11"
                data-testid="subject-unlock-pin"
              />
              <Button
                type="submit"
                variant={passkeyAvailable() ? "outline" : "default"}
                class="min-h-11 shrink-0"
                disabled={busy() !== null || pin().length === 0}
              >
                <T>Unlock</T>
              </Button>
            </form>
          </Show>

          <Show
            when={!passkeyAvailable() && !pinAvailable() && privacy.state()}
          >
            <p class="text-sm text-muted-foreground">
              <T>
                No passkey or PIN is available on this device. Sign in again to
                unlock.
              </T>
            </p>
          </Show>

          <Show when={error()}>
            {(message) => (
              <p class="text-sm text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>

          <button
            type="button"
            class="self-start text-xs text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50"
            disabled={busy() !== null}
            onClick={() => void run("reauth", unlockSubjectsWithReauth)}
          >
            <T>Forgot your PIN? Unlock after signing in again</T>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
