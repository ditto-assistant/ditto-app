import { LifeBuoy, Loader2 } from "lucide-solid"
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js"
import RecoveryScanner from "@/components/modals/Settings/secrets/RecoveryScanner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useRestoreSovereign } from "@/hooks/useSovereignMemory"
import { msg, T, useT } from "@/i18n"
import type { RestoreResult } from "@heyditto/sovereign-memory/vault"
import { passkeyVaultAvailable } from "@heyditto/sovereign-memory/passkey"
import { parseRecoveryScan } from "@/lib/vaultRecoveryScanner"
import { sovereignErrorMessage } from "./sovereignErrors"

/**
 * Disaster restore: camera QR scan, a dropped recovery PDF or image, or a
 * typed `ditto_rec_` code. The code opens the root key in this tab's memory,
 * this device joins the signed roster, and synced memories are pulled and
 * decrypted here. The code itself is never sent to Ditto.
 */
export default function SovereignRestoreForm(props: {
  onRestored?: (result: RestoreResult) => void
  onCancel?: () => void
}) {
  const t = useT()
  const restore = useRestoreSovereign()
  const inputId = createUniqueId()
  const [code, setCode] = createSignal("")
  const [error, setError] = createSignal<string | null>(null)
  const [result, setResult] = createSignal<RestoreResult | null>(null)
  let disposed = false
  onCleanup(() => {
    disposed = true
    setCode("")
  })

  const submit = (passkey = false) => {
    if (restore.isPending) return
    const parsed = passkey ? null : parseRecoveryScan(code())
    if (!passkey && !parsed) {
      setError(
        t(
          msg(
            "That isn't a Ditto recovery code. It starts with ditto_rec_ and has 64 more characters."
          )
        )
      )
      return
    }
    setError(null)
    restore
      .mutate(parsed ? { code: parsed } : { passkey: true })
      .then((restored) => {
        if (!disposed) {
          setCode("")
          setResult(restored)
        }
        // The refreshed status can remove this form before it settles.
        props.onRestored?.(restored)
      })
      .catch((err: unknown) => {
        if (disposed) return
        setError(
          sovereignErrorMessage(err, t, t(msg("Couldn't restore your vault")))
        )
      })
  }

  return (
    <div class="space-y-3" data-testid="sovereign-restore">
      <div class="flex items-center gap-2 text-sm font-semibold">
        <LifeBuoy class="size-4 shrink-0" aria-hidden="true" />
        <h4 class="m-0 text-sm font-semibold">
          <T>Restore your vault</T>
        </h4>
      </div>
      <Show
        when={result()}
        fallback={
          <>
            <Show when={passkeyVaultAvailable()}>
              <Button
                type="button"
                disabled={restore.isPending}
                onClick={() => submit(true)}
              >
                <T>Add this device with a passkey</T>
              </Button>
            </Show>
            <p class="text-xs text-muted-foreground">
              <T>
                Scan the QR code, drop in your recovery PDF, or type the code.
                Your vault opens on this device, and the code never leaves it.
              </T>
            </p>
            <RecoveryScanner
              disabled={restore.isPending}
              scannedMessage={t(
                msg("Recovery code added. Choose Restore to continue.")
              )}
              onScan={(scanned) => {
                setCode(scanned)
                setError(null)
              }}
            />
            <form
              class="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                submit()
              }}
            >
              <label class="block text-sm font-medium" for={inputId}>
                <T>Recovery code</T>
              </label>
              <Input
                id={inputId}
                class="min-h-11 w-full font-mono"
                type="password"
                autocomplete="off"
                spellcheck={false}
                placeholder="ditto_rec_…"
                value={code()}
                disabled={restore.isPending}
                onInput={(event) => {
                  setCode(event.currentTarget.value.trim())
                  if (error()) setError(null)
                }}
              />
              <Show when={error()}>
                {(message) => (
                  <p
                    role="alert"
                    class="text-xs text-destructive"
                    data-testid="sovereign-restore-error"
                  >
                    {message()}
                  </p>
                )}
              </Show>
              <div class="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  class="min-h-11"
                  disabled={!code() || restore.isPending}
                  aria-busy={restore.isPending ? "true" : "false"}
                >
                  <Show when={restore.isPending}>
                    <Loader2
                      class="mr-1.5 size-4 animate-spin"
                      aria-hidden="true"
                    />
                  </Show>
                  <T>Restore</T>
                </Button>
                <Show when={props.onCancel}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    disabled={restore.isPending}
                    onClick={() => props.onCancel?.()}
                  >
                    <T>Back</T>
                  </Button>
                </Show>
              </div>
            </form>
          </>
        }
      >
        {(restored) => (
          <p
            role="status"
            class="text-sm text-emerald-600 dark:text-emerald-500"
            data-testid="sovereign-restore-done"
          >
            {t(
              msg(
                "Vault restored on this device. Memories decrypted here: {{count}}."
              ),
              { count: restored().restored }
            )}
          </p>
        )}
      </Show>
    </div>
  )
}
