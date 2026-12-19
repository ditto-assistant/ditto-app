import { useSecretsKeyring } from "@/hooks/useSecrets"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeaturesAnswer } from "@/hooks/useFeatures"
import {
  useSovereignMemoryEnabled,
  useSovereignStatus,
} from "@/hooks/useSovereignMemory"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { SovereignFactsUnlock } from "@/components/memories/SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { T } from "@/i18n"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import { openSecretSession } from "@/lib/sovereign/secrets"
import type { UnlockRequest } from "@/lib/sovereign/unlock"
import type { JSX } from "@solidjs/web"

export function VaultSecrets(props: {
  children: JSX.Element
  onSecurity: () => void
}) {
  const { user } = useAuth()
  const answer = useFeaturesAnswer()
  const keyring = useSecretsKeyring()
  const enabled = useSovereignMemoryEnabled()
  const status = useSovereignStatus(() => answer() === "current" && enabled())
  return (
    <Show when={user()?.uid} keyed>
      {(uid) => (
        <Show
          when={answer() === "current"}
          fallback={<T>Checking vault access…</T>}
        >
          <Show
            when={
              keyring.isSuccess &&
              keyring.data?.legacyPasswordAllowed !== undefined
            }
            fallback={
              <Button onClick={() => void keyring.refetch()}>
                <T>Check vault access</T>
              </Button>
            }
          >
            <Show
              when={
                keyring.data?.legacyPasswordAllowed === false ||
                (enabled() && status.isSuccess && status.data?.enrolled)
              }
              fallback={props.children}
            >
              <Show
                when={enabled()}
                fallback={<T>Your vault is unavailable on this device.</T>}
              >
                <Show
                  when={status.isSuccess}
                  fallback={
                    <Button onClick={() => void status.refetch()}>
                      <T>Check vault access</T>
                    </Button>
                  }
                >
                  <Show
                    when={status.data?.enrolled}
                    fallback={
                      <Button onClick={props.onSecurity}>
                        <T>Set up your vault in Memory privacy</T>
                      </Button>
                    }
                  >
                    <VaultItems uid={uid} onSecurity={props.onSecurity} />
                  </Show>
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>
      )}
    </Show>
  )
}
type Session = Awaited<ReturnType<typeof openSecretSession>>
function VaultItems(props: { uid: string; onSecurity: () => void }) {
  const { user } = useAuth()
  const [items, setItems] = createSignal<{ name: string; id: string }[] | null>(
    null
  )
  const [name, setName] = createSignal("")
  const [value, setValue] = createSignal("")
  const [editing, setEditing] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [shown, setShown] = createSignal<{ id: string; value: string }>()
  const [removing, setRemoving] = createSignal<string>()
  let generation = 0
  let session: Session | undefined
  let hide: ReturnType<typeof setTimeout> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const reset = () => {
    setValue("")
    setName("")
    setEditing(undefined)
    setRemoving(undefined)
    setShown(undefined)
    clearTimeout(hide)
  }
  const lock = () => {
    generation++
    session?.close()
    session = undefined
    clearTimeout(timeout)
    reset()
    setBusy(false)
    setItems(null)
  }
  const visibility = () => {
    if (document.hidden) lock()
  }
  document.addEventListener("visibilitychange", visibility)
  onCleanup(() => {
    document.removeEventListener("visibilitychange", visibility)
    lock()
  })
  const unlock = async (request: UnlockRequest) => {
    const attempt = ++generation
    const current = () => generation === attempt && user()?.uid === props.uid
    const opened = await openSecretSession(
      {
        uid: props.uid,
        transport: sovereignHttpTransport,
        store: createBrowserDeviceStore(),
        current,
      },
      request
    )
    try {
      const rows = await opened.list()
      if (!current()) {
        opened.close()
        return
      }
      session = opened
      setItems(rows)
      setFailed(false)
      timeout = setTimeout(lock, 120000)
    } catch (e) {
      opened.close()
      throw e
    }
  }
  const run = async (action: (active: Session) => Promise<void>) => {
    if (!session || busy()) return
    const attempt = generation
    setBusy(true)
    try {
      await action(session)
    } catch {
      if (attempt === generation) {
        lock()
        setFailed(true)
      }
    } finally {
      if (attempt === generation) setBusy(false)
    }
  }
  return (
    <section class="space-y-4">
      <h2 class="text-base font-semibold">
        <T>Vault secrets</T>
      </h2>
      <p class="text-sm text-muted-foreground">
        <T>
          Your memories and secrets use one vault. Only your devices can open
          these items. Automations can’t use them. Older logins and keys haven’t
          been moved.
        </T>
      </p>
      <Show when={failed()}>
        <p role="alert">
          <T>Check your connection and unlock again to check your changes.</T>
        </p>
      </Show>
      <Show
        when={items()}
        fallback={
          <>
            <SovereignFactsUnlock unlock={unlock} vault />
            <Button variant="outline" onClick={props.onSecurity}>
              <T>Pair or restore this device</T>
            </Button>
          </>
        }
      >
        <div class="flex items-center gap-3">
          <Button variant="outline" onClick={lock}>
            <T>Lock now</T>
          </Button>
          <T>Locks after two minutes or when hidden.</T>
        </div>
        <For each={items()}>
          {(row) => (
            <div class="space-y-2 rounded-xl border border-border p-3">
              <p class="break-all font-medium">{row.name}</p>
              <Show when={shown()?.id === row.id}>
                <code class="block break-all">{shown()?.value}</code>
              </Show>
              <div class="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy()}
                  onClick={() =>
                    void run(async (active) => {
                      if (shown()?.id === row.id) {
                        setShown(undefined)
                        return
                      }
                      setShown({
                        id: row.id,
                        value: await active.reveal(row.id),
                      })
                      clearTimeout(hide)
                      hide = setTimeout(() => setShown(undefined), 15000)
                    })
                  }
                >
                  <Show when={shown()?.id === row.id} fallback={<T>Reveal</T>}>
                    <T>Hide</T>
                  </Show>
                </Button>
                <Button
                  variant="outline"
                  disabled={busy()}
                  onClick={() => {
                    reset()
                    setEditing(row.id)
                    setName(row.name)
                  }}
                >
                  <T>Replace</T>
                </Button>
                <Show
                  when={removing() === row.id}
                  fallback={
                    <Button
                      variant="outline"
                      disabled={busy()}
                      onClick={() => setRemoving(row.id)}
                    >
                      <T>Delete</T>
                    </Button>
                  }
                >
                  <Button
                    disabled={busy()}
                    onClick={() =>
                      void run(async (active) => {
                        await active.remove(row.id)
                        reset()
                        setItems(await active.list())
                      })
                    }
                  >
                    <T>Confirm deletion</T>
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setRemoving(undefined)}
                  >
                    <T>Cancel</T>
                  </Button>
                </Show>
              </div>
            </div>
          )}
        </For>
        <form
          class="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async (active) => {
              await active.save(name(), value(), editing())
              reset()
              setItems(await active.list())
            })
          }}
        >
          <label>
            <T>Secret name</T>
            <Input
              disabled={busy()}
              required
              maxlength={128}
              autocomplete="off"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </label>
          <label>
            <T>Secret value</T>
            <Input
              disabled={busy()}
              required
              maxlength={8192}
              autocomplete="off"
              type="password"
              value={value()}
              onInput={(e) => setValue(e.currentTarget.value)}
            />
          </label>
          <Button type="submit" disabled={busy() || !name().trim() || !value()}>
            <Show when={editing()} fallback={<T>Save secret</T>}>
              <T>Replace secret</T>
            </Show>
          </Button>
          <Show when={editing()}>
            <Button
              type="button"
              variant="outline"
              disabled={busy()}
              onClick={reset}
            >
              <T>Cancel</T>
            </Button>
          </Show>
        </form>
      </Show>
    </section>
  )
}
