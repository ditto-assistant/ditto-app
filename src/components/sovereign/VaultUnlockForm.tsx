import { Loader2 } from "lucide-solid"
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { SovereignCryptoError } from "@/lib/sovereign/crypto"
import { passkeyVaultAvailable } from "@/lib/sovereign/passkey"
import type { UnlockRequest } from "@/lib/sovereign/unlock"
import { sovereignErrorMessage } from "./sovereignErrors"

/**
 * Passkey, passphrase or recovery code, for what needs the root key: a new
 * space's id, or a change to the vault's passkeys.
 */
export function VaultUnlockForm(props: {
  submitLabel: string
  /** What failed, for the error message. */
  operation: string
  disabled?: boolean
  pending: boolean
  onSubmit: (unlock: UnlockRequest) => Promise<void>
}) {
  const t = useT()
  const secretId = createUniqueId()
  const [secret, setSecret] = createSignal("")
  const [error, setError] = createSignal("")
  onCleanup(() => setSecret(""))
  // `pending` is the caller's, and may come after its own first steps.
  let submitting = false
  const submit = async (unlock: UnlockRequest) => {
    if (submitting || props.pending || props.disabled) return
    submitting = true
    setError("")
    try {
      await props.onSubmit(unlock)
      setSecret("")
    } catch (err) {
      setError(
        err instanceof SovereignCryptoError && err.code === "unwrap_failed"
          ? t(
              msg(
                "That passphrase or code doesn't open your vault. Nothing was changed."
              )
            )
          : sovereignErrorMessage(err, t, props.operation)
      )
    } finally {
      submitting = false
    }
  }
  return (
    <form
      class="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        const value = secret()
        if (!value) return
        void submit(
          /^ditto_rec_[0-9a-f]{64}$/i.test(value.trim())
            ? { kind: "recovery", code: value.trim().toLowerCase() }
            : { kind: "passphrase", passphrase: value }
        )
      }}
    >
      <Show when={passkeyVaultAvailable()}>
        <Button
          type="button"
          class="min-h-11"
          disabled={props.disabled || props.pending}
          onClick={() => void submit({ kind: "passkey" })}
        >
          <T>Continue with a passkey</T>
        </Button>
      </Show>
      <label class="block text-sm font-medium" for={secretId}>
        <T>Vault passphrase or recovery code</T>
      </label>
      <div class="flex flex-wrap gap-2">
        <Input
          id={secretId}
          class="min-h-11 min-w-0 flex-1"
          type="password"
          autocomplete="off"
          value={secret()}
          disabled={props.pending}
          onInput={(event) => setSecret(event.currentTarget.value)}
        />
        <Button
          type="submit"
          variant="outline"
          class="min-h-11"
          disabled={props.disabled || props.pending || !secret()}
          aria-busy={props.pending ? "true" : "false"}
        >
          <Show when={props.pending}>
            <Loader2 class="mr-1.5 size-4 animate-spin" aria-hidden="true" />
          </Show>
          {props.submitLabel}
        </Button>
      </div>
      <Show when={error()}>
        <p role="alert" class="text-xs text-destructive">
          {error()}
        </p>
      </Show>
    </form>
  )
}
