import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, onCleanup, Show } from "solid-js"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import {
  SOVEREIGN_DEVICE_KEY,
  SOVEREIGN_ROSTER_KEY,
  SOVEREIGN_STATUS_KEY,
  sovereignPlatform,
} from "@/hooks/useSovereignMemory"
import { T } from "@/i18n"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { createIntroduction, pairDevice } from "@heyditto/sovereign-memory/pair"
import type { RestoreResult } from "@heyditto/sovereign-memory/vault"

export function DevicePairing(props: {
  existing: boolean
  onRestored: (result: RestoreResult) => void
}) {
  const { user } = useAuth()
  return (
    <Show when={user()?.uid} keyed>
      {(uid) => (
        <AccountPairing
          uid={uid}
          existing={props.existing}
          onRestored={props.onRestored}
        />
      )}
    </Show>
  )
}

function AccountPairing(props: {
  uid: string
  existing: boolean
  onRestored: (result: RestoreResult) => void
}) {
  const { user } = useAuth()
  const client = useQueryClient()
  const uid = props.uid
  const [invite, setInvite] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const current = () => !disposed && !!uid && user()?.uid === uid
  onCleanup(() => {
    disposed = true
    clearTimeout(timer)
    setPassword("")
    setInvite("")
  })
  const start = async () => {
    if (!uid || !current() || busy()) return
    const ctx = {
      uid,
      store: createBrowserDeviceStore(),
      transport: sovereignHttpTransport,
      current,
    }
    setBusy(true)
    setFailed(false)
    try {
      if (props.existing) {
        const token = await createIntroduction(ctx)
        if (current()) {
          setInvite(token)
          clearTimeout(timer)
          timer = setTimeout(() => setInvite(""), 120000)
        }
      } else {
        const pending = pairDevice(
          { ...ctx, platform: sovereignPlatform() },
          invite(),
          password()
        )
        setPassword("")
        const result = await pending
        if (current()) {
          props.onRestored(result)
          await Promise.all([
            client.invalidateQueries({ queryKey: ["secrets", "keyring"] }),
            client.invalidateQueries({ queryKey: [SOVEREIGN_DEVICE_KEY, uid] }),
            client.invalidateQueries({ queryKey: [SOVEREIGN_ROSTER_KEY, uid] }),
            client.invalidateQueries({ queryKey: [SOVEREIGN_STATUS_KEY] }),
          ])
        }
      }
    } catch {
      if (current()) setFailed(true)
    } finally {
      if (current()) setBusy(false)
    }
  }
  return (
    <details
      class="space-y-3 border-t border-border pt-4"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setPassword("")
          setInvite("")
          setFailed(false)
        }
      }}
    >
      <summary class="cursor-pointer font-medium">
        <Show when={props.existing} fallback={<T>Pair from another device</T>}>
          <T>Pair another device</T>
        </Show>
      </summary>
      <Show
        when={props.existing}
        fallback={
          <form
            class="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void start()
            }}
          >
            <p class="text-sm">
              <T>
                Choose Pair another device on your trusted device. Paste its
                invitation here within two minutes. Your vault passphrase stays
                on this device.
              </T>
            </p>
            <label>
              <T>Pairing invitation</T>
              <Input
                autocomplete="off"
                spellcheck={false}
                disabled={busy()}
                value={invite()}
                onInput={(e) => setInvite(e.currentTarget.value)}
              />
            </label>
            <label>
              <T>Vault passphrase</T>
              <Input
                autocomplete="off"
                type="password"
                disabled={busy()}
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
              />
            </label>
            <Button type="submit" disabled={busy() || !invite() || !password()}>
              <T>Pair this device</T>
            </Button>
          </form>
        }
      >
        <p class="text-sm">
          <T>
            Sign in to the same account on your new device. Choose Pair from
            another device and paste this invitation within two minutes. You’ll
            need your vault passphrase.
          </T>
        </p>
        <Button disabled={busy()} onClick={() => void start()}>
          <T>Create invitation</T>
        </Button>
        <Show when={invite()}>
          <label>
            <T>Pairing invitation</T>
            <Input
              readonly
              value={invite()}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
        </Show>
      </Show>
      <Show when={failed()}>
        <p role="alert">
          <T>
            Pairing needs a vault passphrase and a current invitation. Try again
            or use your recovery PDF.
          </T>
        </p>
      </Show>
    </details>
  )
}
