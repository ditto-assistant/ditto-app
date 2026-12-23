import { createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { sovereignErrorMessage } from "@/components/sovereign/sovereignErrors"
import { msg, T, useT } from "@/i18n"
import { SovereignCryptoError } from "@/lib/sovereign/crypto"
import { passkeyVaultAvailable } from "@/lib/sovereign/passkey"
import type { UnlockRequest } from "@/lib/sovereign/unlock"

export function SovereignFactsUnlock(props: {
  vault?: boolean
  unlock: (request: UnlockRequest) => Promise<void>
}) {
  const t = useT()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [secret, setSecret] = createSignal("")
  const submit = async (request: UnlockRequest) => {
    if (busy()) return
    setBusy(true)
    setSecret("")
    setError("")
    try {
      await props.unlock(request)
    } catch (err) {
      setError(
        err instanceof SovereignCryptoError && err.code === "unwrap_failed"
          ? t(
              msg(
                "That unlock method didn't open this vault. Try again or use your recovery PDF."
              )
            )
          : sovereignErrorMessage(
              err,
              t,
              t(msg("Couldn't unlock Sovereign Memory"))
            )
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="space-y-3">
      <h2 class="font-semibold">
        <Show when={props.vault} fallback={<T>Unlock Sovereign Memory</T>}>
          <T>Unlock your vault</T>
        </Show>
      </h2>
      <p class="text-sm text-muted-foreground">
        <Show
          when={!props.vault && passkeyVaultAvailable()}
          fallback={
            <T>
              On a new device, go to Settings → Security to restore your vault
              from the recovery PDF. On a registered device, enter your vault
              passphrase or recovery code.
            </T>
          }
        >
          <T>
            On a new device, unlocking with your vault passkey adds this device
            to your vault. You can also restore from your recovery PDF in
            Settings.
          </T>
        </Show>
      </p>
      <Show when={passkeyVaultAvailable()}>
        <Button
          disabled={busy()}
          onClick={() => void submit({ kind: "passkey" })}
        >
          <T>Unlock with a passkey</T>
        </Button>
      </Show>
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const value = secret()
          if (value)
            void submit(
              /^ditto_rec_[0-9a-f]{64}$/i.test(value.trim())
                ? { kind: "recovery", code: value.trim().toLowerCase() }
                : { kind: "passphrase", passphrase: value }
            )
        }}
      >
        <label class="space-y-1 text-sm">
          <T>Vault passphrase or recovery code on a registered device</T>
          <Input
            type="password"
            autocomplete="off"
            disabled={busy()}
            value={secret()}
            onInput={(event) => setSecret(event.currentTarget.value)}
          />
        </label>
        <Button type="submit" variant="outline" disabled={busy() || !secret()}>
          <T>Unlock</T>
        </Button>
      </form>
      <Show when={error()}>
        <p role="alert" class="text-sm text-destructive">
          {error()}
        </p>
      </Show>
    </div>
  )
}
