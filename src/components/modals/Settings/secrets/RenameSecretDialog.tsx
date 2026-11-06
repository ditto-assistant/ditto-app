import { createEffect, createSignal, Show, untrack } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { renameSecret, type SecretMetadata } from "@/api/secrets"
import { useAuth } from "@/hooks/useAuth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { msg, T, useT } from "@/i18n"

export default function RenameSecretDialog(props: {
  secret?: SecretMetadata
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  // Bind at selection, never to the first account that later restores auth.
  // Unknown or changed identity closes this selection; reopen with fresh metadata.
  const ownerId = untrack(() => user()?.uid)
  const queries = useQueryClient()
  const [name, setName] = createSignal("")
  const [passphrase, setPassphrase] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const [problem, setProblem] = createSignal<UserFacingError>()
  let session = 0
  createEffect(
    () => [props.secret, user()?.uid] as const,
    ([secret, uid]) => {
      session++
      setName(secret?.name ?? "")
      setPassphrase("")
      setPending(false)
      setProblem(undefined)
      if (ownerId !== uid) props.onClose()
    }
  )
  const valid = () =>
    /^[A-Z][A-Z0-9_]{0,63}$/.test(name()) && name() !== props.secret?.name
  const close = () => {
    setPassphrase("")
    props.onClose()
  }
  const submit = async (event: Event) => {
    event.preventDefault()
    const secret = props.secret
    const owner = user()
    if (
      !secret ||
      !owner ||
      owner.uid !== ownerId ||
      !valid() ||
      !passphrase() ||
      pending()
    )
      return
    const started = session
    const input = {
      name: secret.name,
      newName: name(),
      scope: secret.scope,
      passphrase: passphrase(),
    }
    setPassphrase("")
    setPending(true)
    setProblem(undefined)
    try {
      const result = await renameSecret(input, owner)
      if (started !== session || owner.uid !== user()?.uid) return
      if (result.err) throw result.err
      await queries.invalidateQueries({ queryKey: ["secrets"] })
      if (started !== session || owner.uid !== user()?.uid) return
      close()
    } catch (error) {
      if (started === session && owner.uid === user()?.uid)
        setProblem(
          toUserFacingError(error, t, {
            operation: t(msg("Couldn't rename the secret")),
          })
        )
    } finally {
      input.passphrase = ""
      if (started === session) setPending(false)
    }
  }
  return (
    <Dialog
      open={!!props.secret}
      onOpenChange={(open) => {
        if (!open && !pending()) close()
      }}
    >
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Rename secret</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              The saved value and permissions stay the same. Update code and
              workflows that refer to the old name.
            </T>
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-4" onSubmit={submit}>
          <label class="block space-y-1">
            <span class="text-sm font-medium">
              <T>New name</T>
            </span>
            <Input
              value={name()}
              onInput={(event) =>
                setName(event.currentTarget.value.toUpperCase())
              }
              disabled={pending()}
              autocomplete="off"
              maxlength={64}
            />
          </label>
          <p class="text-xs text-muted-foreground">
            <T>
              Start with a letter; use letters, numbers, or underscores, up to
              64 characters.
            </T>
          </p>
          <label class="block space-y-1">
            <span class="text-sm font-medium">
              <T>Vault passphrase</T>
            </span>
            <Input
              type="password"
              autocomplete="current-password"
              value={passphrase()}
              onInput={(event) => setPassphrase(event.currentTarget.value)}
              disabled={pending()}
            />
          </label>
          <Show when={problem()}>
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
                      close()
                      sendErrorFeedback(
                        failure(),
                        t,
                        "Settings > Secrets > Rename"
                      )
                    }}
                  >
                    <T>Send feedback</T>
                  </Button>
                </Show>
              </div>
            )}
          </Show>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={pending()}
              onClick={close}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              disabled={!valid() || !passphrase() || pending()}
            >
              {pending() ? <T>Renaming...</T> : <T>Rename secret</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
