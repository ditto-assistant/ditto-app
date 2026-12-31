import { Check, Fingerprint, Plus } from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import {
  useChangeVaultPasskeys,
  useVaultPasskeys,
  type VaultPasskeyView,
} from "@/hooks/useSovereignMemory"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import {
  passkeyVaultAvailable,
  setupVaultPasskey,
} from "@/lib/sovereign/passkey"
import { MAX_PASSKEY_NAME, MAX_PASSKEYS } from "@/lib/sovereign/passkeys"
import type { PasskeyFactorInput } from "@/lib/sovereign/vault"
import { toast } from "@/lib/toast"
import { sovereignErrorMessage } from "./sovereignErrors"
import { VaultUnlockForm } from "./VaultUnlockForm"

/** The passkeys that open the vault, on a device that is in it. */
export function VaultPasskeys() {
  const t = useT()
  const { locale } = useAppLocale()
  const query = useVaultPasskeys()
  const change = useChangeVaultPasskeys()
  const [adding, setAdding] = createSignal(false)
  const [removing, setRemoving] = createSignal<string | null>(null)
  const passkeys = createMemo((): VaultPasskeyView[] => queryData(query) ?? [])
  const label = (passkey: VaultPasskeyView) =>
    passkey.name || t(msg("Passkey from setup"))

  return (
    <div
      class="space-y-2 border-t border-border pt-4"
      data-testid="vault-passkeys"
    >
      <h4 class="m-0 text-sm font-semibold">
        <T>Passkeys</T>
      </h4>
      <p class="text-xs text-muted-foreground">
        <T>
          Any one of these opens your vault. Add a second one as a backup, such
          as a hardware security key. Ditto can read the names, but can't use
          the passkeys.
        </T>
      </p>
      <Show when={query.isError}>
        <div role="alert" class="flex flex-wrap items-center gap-2">
          <p class="text-xs text-destructive">
            <T>Couldn't check your vault's passkeys.</T>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <ul class="m-0 list-none divide-y divide-border p-0">
        <For each={passkeys()} keyed={(passkey) => passkey.credentialId}>
          {(passkey) => (
            <li class="space-y-3 py-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-2 text-sm">
                  <Fingerprint class="size-4 shrink-0" aria-hidden="true" />
                  <span class="min-w-0 truncate">{label(passkey())}</span>
                  <Show when={passkey().addedAt}>
                    {(addedAt) => (
                      <span class="shrink-0 text-xs text-muted-foreground">
                        {new Date(addedAt() * 1000).toLocaleDateString(
                          locale(),
                          { dateStyle: "medium" }
                        )}
                      </span>
                    )}
                  </Show>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  class="min-h-11"
                  aria-label={t(msg("Remove {{name}}"), {
                    name: label(passkey()),
                  })}
                  disabled={change.isPending}
                  onClick={() => {
                    setAdding(false)
                    setRemoving(passkey().credentialId)
                  }}
                >
                  <T>Remove</T>
                </Button>
              </div>
              <Show when={removing() === passkey().credentialId}>
                <div class="space-y-3">
                  <p class="text-sm">
                    <Show
                      when={passkeys().length > 1}
                      fallback={
                        <T>
                          This is your only passkey. Without it, new devices
                          need your recovery PDF, or your passphrase if you set
                          one.
                        </T>
                      }
                    >
                      <T>
                        It stops opening your vault. Your other passkeys and
                        your recovery PDF still work.
                      </T>
                    </Show>
                  </p>
                  <VaultUnlockForm
                    submitLabel={t(msg("Remove passkey"))}
                    operation={t(msg("Couldn't remove the passkey"))}
                    pending={change.isPending}
                    onSubmit={async (unlock) => {
                      await change.mutate({
                        unlock,
                        remove: passkey().credentialId,
                      })
                      setRemoving(null)
                      toast.success(
                        t(
                          msg(
                            "Passkey removed. You can delete it from your password manager too."
                          )
                        )
                      )
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    disabled={change.isPending}
                    onClick={() => setRemoving(null)}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show
        when={
          query.isSuccess &&
          passkeyVaultAvailable() &&
          passkeys().length < MAX_PASSKEYS
        }
      >
        <Show
          when={adding()}
          fallback={
            <Button
              type="button"
              variant="secondary"
              class="min-h-11"
              disabled={change.isPending}
              onClick={() => {
                setRemoving(null)
                setAdding(true)
              }}
            >
              <Plus class="mr-1.5 size-4" aria-hidden="true" />
              <T>Add a passkey</T>
            </Button>
          }
        >
          <AddPasskey
            change={change}
            existing={passkeys().map((passkey) => passkey.credentialId)}
            onClose={() => setAdding(false)}
          />
        </Show>
      </Show>
    </div>
  )
}

/** Two prompts, each from its own press: the new passkey, then one that works. */
function AddPasskey(props: {
  change: ReturnType<typeof useChangeVaultPasskeys>
  existing: string[]
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const nameId = createUniqueId()
  const [name, setName] = createSignal("")
  const [created, setCreated] = createSignal<PasskeyFactorInput | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  let disposed = false
  onCleanup(() => {
    disposed = true
    created()?.prfOutput.fill(0)
  })

  const create = async () => {
    const uid = user()?.uid
    if (!uid || busy() || !name().trim()) return
    setBusy(true)
    setError("")
    try {
      const passkey = await setupVaultPasskey({
        uid,
        userName: user()?.email ?? "Ditto",
        exclude: props.existing,
      })
      if (disposed) passkey.prfOutput.fill(0)
      else setCreated(passkey)
    } catch (err) {
      if (!disposed)
        setError(
          sovereignErrorMessage(err, t, t(msg("Couldn't add a passkey")))
        )
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  return (
    <div class="space-y-3" data-testid="vault-passkey-add">
      <div class="space-y-1">
        <label class="block text-sm font-medium" for={nameId}>
          <T>Passkey name</T>
        </label>
        <Input
          id={nameId}
          class="min-h-11 w-full"
          maxlength={MAX_PASSKEY_NAME}
          placeholder={t(msg("Blue security key"))}
          value={name()}
          disabled={busy() || props.change.isPending}
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </div>
      <Show
        when={created()}
        fallback={
          <Button
            type="button"
            class="min-h-11"
            disabled={busy() || !name().trim()}
            aria-busy={busy() ? "true" : "false"}
            onClick={() => void create()}
          >
            <Fingerprint class="mr-1.5 size-4" aria-hidden="true" />
            <T>Create the passkey</T>
          </Button>
        }
      >
        {(passkey) => (
          <>
            <p class="flex items-start gap-1.5 text-sm">
              <Check class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <T>
                The new passkey is ready. To finish, open your vault with one
                that already works.
              </T>
            </p>
            <VaultUnlockForm
              submitLabel={t(msg("Add passkey"))}
              operation={t(msg("Couldn't add a passkey"))}
              disabled={!name().trim()}
              pending={props.change.isPending}
              onSubmit={async (unlock) => {
                await props.change.mutate({
                  unlock,
                  add: { ...passkey(), name: name().trim() },
                })
                toast.success(t(msg("Passkey added")))
                props.onClose()
              }}
            />
          </>
        )}
      </Show>
      <Show when={error()}>
        <p role="alert" class="text-xs text-destructive">
          {error()}
        </p>
      </Show>
      <Button
        type="button"
        variant="ghost"
        class="min-h-11"
        disabled={busy() || props.change.isPending}
        onClick={() => props.onClose()}
      >
        <T>Cancel</T>
      </Button>
    </div>
  )
}
