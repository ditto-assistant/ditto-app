import { type Draft, ProfileEditor } from "./ProfileEditor"
import {
  type Kind,
  ProfileConflict,
  profileKind,
  profileSource,
  readProfile,
  templates,
} from "@/lib/sovereign/profiles"
import { OlderPassphraseError } from "@/lib/sovereign/legacyImport"
import { useSecretsKeyring, useSecretsList } from "@/hooks/useSecrets"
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
                (enabled() &&
                  (keyring.data?.configured !== true ||
                    !status.isSuccess ||
                    status.data?.enrolled))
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
                      <section class="space-y-4">
                        <VaultIntro>
                          <p>
                            <T>
                              Keep passwords, API keys, addresses and secure
                              notes in your vault. To create it, set up
                              Sovereign Memory first.
                            </T>
                          </p>
                        </VaultIntro>
                        <Button onClick={props.onSecurity}>
                          <T>Set up your vault in Memory privacy</T>
                        </Button>
                      </section>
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

/** What the vault is, in the same words before and after it is set up. */
function VaultIntro(props: { children?: JSX.Element }) {
  return (
    <div class="space-y-4">
      <h2 class="text-base font-semibold">
        <T>Vault secrets</T>
      </h2>
      <div class="space-y-2 text-sm text-muted-foreground">
        {props.children}
        <p>
          <T>
            Your memories and secrets use one vault. Only your devices can open
            these items. Cloud automations can’t use them.
          </T>
        </p>
      </div>
    </div>
  )
}

class VerificationFailure extends Error {}
type Session = Awaited<ReturnType<typeof openSecretSession>>
function VaultItems(props: { uid: string; onSecurity: () => void }) {
  const { user } = useAuth()
  const legacy = useSecretsList()
  const [source, setSource] = createSignal<string>()
  const [items, setItems] = createSignal<Awaited<
    ReturnType<Session["list"]>
  > | null>(null)
  const [unsupported, setUnsupported] = createSignal<string>()
  const [draft, setDraft] = createSignal<Draft>()
  const [name, setName] = createSignal("")
  const [value, setValue] = createSignal("")
  const [editing, setEditing] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal<false | true | "verification">(false)
  const [shown, setShown] = createSignal<{ id: string; value: string }>()
  const [removing, setRemoving] = createSignal<string>()
  let older: HTMLInputElement | undefined
  const [importError, setImportError] = createSignal<
    false | "password" | "partial" | "failed"
  >(false)
  let importing: Session | undefined
  const [interrupted, setInterrupted] = createSignal(false)
  let generation = 0
  let session: Session | undefined
  let hide: ReturnType<typeof setTimeout> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const reset = () => {
    setDraft(undefined)
    setUnsupported(undefined)
    setValue("")
    setName("")
    setEditing(undefined)
    setSource(undefined)
    setRemoving(undefined)
    setShown(undefined)
    clearTimeout(hide)
  }
  const lock = () => {
    if (importing) {
      setInterrupted(true)
      importing = undefined
    }
    if (older) older.value = ""
    setImportError(false)
    generation++
    session?.close()
    session = undefined
    clearTimeout(timeout)
    reset()
    setBusy(false)
    setItems(null)
  }
  const armTimeout = () => {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      if (busy()) setFailed(true)
      lock()
    }, 120000)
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
      setInterrupted(false)
      armTimeout()
    } catch (e) {
      opened.close()
      throw e
    }
  }
  const run = async (action: (active: Session) => Promise<void>) => {
    if (!session || busy()) return
    const attempt = generation
    armTimeout()
    setBusy(true)
    try {
      await action(session)
    } catch (error) {
      if (error instanceof ProfileConflict && attempt === generation)
        throw error
      if (attempt === generation) {
        lock()
        setFailed(error instanceof VerificationFailure ? "verification" : true)
      }
    } finally {
      if (attempt === generation) setBusy(false)
    }
  }
  return (
    <section class="space-y-4">
      <VaultIntro />
      <Show when={interrupted()}>
        <p role="alert">
          <T>
            The vault locked during copying. Unlock and retry to resume.
            Verified copies will be skipped.
          </T>
        </p>
      </Show>
      <Show when={failed() && !interrupted()}>
        <p role="alert">
          <Show
            when={failed() === "verification"}
            fallback={
              <T>
                Check your connection and unlock again to check your changes.
              </T>
            }
          >
            <T>
              The saved value didn’t match. Keep your original copy and unlock
              again to check the item.
            </T>
          </Show>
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
        <Show
          when={draft()}
          keyed
          fallback={
            <>
              <div class="space-y-2">
                <h3 class="font-medium">
                  <T>Add an item</T>
                </h3>
                <div class="flex flex-wrap gap-2">
                  <For each={Object.keys(templates) as Kind[]}>
                    {(kind) => (
                      <Button
                        variant="outline"
                        disabled={busy() || !!value() || !!name()}
                        onClick={() => {
                          reset()
                          setDraft({ kind, name: "" })
                        }}
                      >
                        {kind}
                      </Button>
                    )}
                  </For>
                </div>
              </div>
              <Show when={legacy.isError}>
                <Button variant="outline" onClick={() => void legacy.refetch()}>
                  <T>Retry loading older secrets</T>
                </Button>
              </Show>
              <Show when={legacy.isSuccess && legacy.data?.secrets.length}>
                <section class="space-y-2">
                  <h3>
                    <T>Older secrets</T>
                  </h3>
                  <p>
                    <T>
                      Copy eligible personal secrets with your old Secrets
                      passphrase, or re-enter individual values. Your passphrase
                      stays on this device. Originals stay in place. Permissions
                      and connected accounts don’t transfer.
                    </T>
                  </p>
                  <Show
                    when={legacy.data?.secrets.some(
                      (row) =>
                        !items()?.some(
                          (item) =>
                            item.source ===
                            JSON.stringify([row.scope, row.name])
                        )
                    )}
                  >
                    <label>
                      <T>Old Secrets passphrase</T>
                      <Input
                        type="password"
                        autocomplete="off"
                        ref={(el) => {
                          older = el
                        }}
                        disabled={busy()}
                      />
                    </label>
                    <Button
                      disabled={busy() || !!value()}
                      onClick={() => {
                        if (!older?.value) return
                        const password = older.value
                        older.value = ""
                        setImportError(false)
                        void run(async (active) => {
                          try {
                            importing = active
                            setInterrupted(false)
                            const skipped = await active.importOlder(password)
                            if (session === active && skipped)
                              setImportError("partial")
                          } catch (error) {
                            if (session === active)
                              setImportError(
                                error instanceof OlderPassphraseError
                                  ? "password"
                                  : "failed"
                              )
                          } finally {
                            if (importing === active) importing = undefined
                          }
                          if (session !== active) return
                          const rows = await active.list()
                          if (session === active) setItems(rows)
                        })
                      }}
                    >
                      <T>Copy personal secrets</T>
                    </Button>
                    <Show when={importError()}>
                      <p role="alert">
                        <Show
                          when={importError() === "password"}
                          fallback={
                            <Show
                              when={importError() === "partial"}
                              fallback={
                                <T>
                                  Couldn’t finish copying. Lock and unlock the
                                  vault to retry.
                                </T>
                              }
                            >
                              <T>
                                Some items couldn’t be copied. Add them
                                individually.
                              </T>
                            </Show>
                          }
                        >
                          <T>
                            Check your old Secrets passphrase and try again.
                          </T>
                        </Show>
                      </p>
                    </Show>
                  </Show>
                  <For each={legacy.isSuccess ? legacy.data?.secrets : []}>
                    {(row) => {
                      const origin = () => JSON.stringify([row.scope, row.name])
                      return (
                        <div class="flex items-center justify-between gap-2">
                          <span class="break-all">
                            {row.scope ? row.scope + " / " : ""}
                            {row.name}
                          </span>
                          <Show
                            when={
                              !items()?.some((item) => item.source === origin())
                            }
                            fallback={<T>Saved in vault</T>}
                          >
                            <Button
                              variant="outline"
                              disabled={busy() || !!value()}
                              onClick={() => {
                                reset()
                                setName(row.name)
                                setSource(origin())
                              }}
                            >
                              <T>Re-enter value</T>
                            </Button>
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                </section>
              </Show>
              <For each={items()}>
                {(row) => (
                  <div class="space-y-2 rounded-xl border border-border p-3">
                    <p class="break-all font-medium">{row.name}</p>
                    <Show when={shown()?.id === row.id}>
                      <code class="block break-all">{shown()?.value}</code>
                    </Show>
                    <div class="flex flex-wrap gap-2">
                      <Show
                        when={profileKind(row.source)}
                        fallback={
                          <>
                            <Button
                              variant="outline"
                              disabled={busy()}
                              onClick={() =>
                                void run(async (active) => {
                                  if (shown()?.id === row.id) {
                                    setShown(undefined)
                                    return
                                  }
                                  const revealed = await active.reveal(row.id)
                                  if (session !== active) return
                                  setShown({ id: row.id, value: revealed })
                                  clearTimeout(hide)
                                  hide = setTimeout(
                                    () => setShown(undefined),
                                    15000
                                  )
                                })
                              }
                            >
                              <Show
                                when={shown()?.id === row.id}
                                fallback={<T>Reveal</T>}
                              >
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
                          </>
                        }
                      >
                        {(kind) => (
                          <Button
                            variant="outline"
                            disabled={busy() || !!value() || !!name()}
                            onClick={() =>
                              void run(async (active) => {
                                const raw = await active.reveal(row.id)
                                if (session !== active) return
                                try {
                                  readProfile(raw)
                                } catch {
                                  setUnsupported(row.id)
                                  return
                                }
                                reset()
                                setDraft({
                                  kind: kind(),
                                  name: row.name,
                                  id: row.id,
                                  raw,
                                })
                              })
                            }
                          >
                            {kind()} · <T>Manage</T>
                          </Button>
                        )}
                      </Show>
                      <Show when={unsupported() === row.id}>
                        <p role="alert">
                          <T>This item cannot be edited on this device.</T>
                        </p>
                      </Show>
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
                              const rows = await active.list()
                              if (session !== active) return
                              reset()
                              setItems(rows)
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
                    if (source() !== undefined) {
                      const entered = value()
                      const id = await active.save(
                        name(),
                        entered,
                        undefined,
                        source()
                      )
                      if ((await active.reveal(id)) !== entered)
                        throw new VerificationFailure()
                    } else await active.save(name(), value(), editing())
                    const rows = await active.list()
                    if (session !== active) return
                    reset()
                    setItems(rows)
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
                <Button
                  type="submit"
                  disabled={busy() || !name().trim() || !value()}
                >
                  <Show when={editing()} fallback={<T>Save secret</T>}>
                    <T>Replace secret</T>
                  </Show>
                </Button>
                <Show when={editing() || source()}>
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
            </>
          }
        >
          {(item) => (
            <ProfileEditor
              draft={item}
              uid={props.uid}
              close={reset}
              current={() =>
                !!session &&
                user()?.uid === props.uid &&
                draft() === item &&
                !document.hidden
              }
              read={async () => {
                if (!session || !item.id) throw new Error("Locked")
                return session.reveal(item.id)
              }}
              save={async (label, raw) =>
                run(async (active) => {
                  const id = await active.save(
                    label,
                    raw,
                    item.id,
                    item.id ? undefined : profileSource(item.kind),
                    item.raw
                  )
                  if ((await active.reveal(id)) !== raw)
                    throw new VerificationFailure()
                  const rows = await active.list()
                  if (session !== active) return
                  reset()
                  setItems(rows)
                })
              }
            />
          )}
        </Show>
      </Show>
    </section>
  )
}
