import {
  createEffect,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import type { privateSession } from "@/lib/sovereign/privateSession"

export function PrivateRecall(props: {
  session: Pick<
    ReturnType<typeof privateSession>,
    "read" | "migrate" | "refresh" | "forget" | "serverOrder"
  >
}) {
  const client = useQueryClient()
  const t = useT()

  const [enabled, setEnabled] = createSignal<boolean>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [progress, setProgress] = createSignal(0)
  const [copied, setCopied] = createSignal<number>()
  const [removed, setRemoved] = createSignal<string[]>([])
  const [serverOrder, setServerOrder] = createSignal(false)
  const orderId = createUniqueId()
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  async function run(action: () => Promise<void>) {
    if (busy()) return
    setBusy(true)
    setError(false)
    try {
      await action()
    } catch {
      if (!disposed) setError(true)
    } finally {
      if (!disposed) setBusy(false)
    }
  }
  const load = () =>
    run(async () => {
      const on = await props.session.read()
      const allowed = on && (await props.session.serverOrder())
      if (disposed) return
      setServerOrder(allowed)
      setEnabled(on)
    })
  createEffect(
    () => props.session,
    () => {
      void load()
    }
  )
  return (
    <section class="space-y-3 rounded-xl border border-border p-4">
      <h3 class="text-base font-semibold">
        <T>Sovereign Memory</T>
      </h3>
      <Show when={enabled() !== undefined}>
        <p
          class="text-sm text-muted-foreground"
          data-testid="private-copy-leaves-out"
        >
          <T>
            For now, the copy in your vault holds text only. It leaves out
            dates, files, images, tool results, your agents' own chats and chats
            synced from connected apps. Ditto's servers still have those.
          </T>
        </p>
      </Show>
      <Show when={enabled() === false}>
        <p class="text-sm text-muted-foreground">
          <T>
            Copy your Personal Space conversations and current facts into
            Sovereign Memory. This device will encrypt them, sync them and check
            the downloaded copy. Originals stay on Ditto's servers, where Ditto
            can still read them. Shared Spaces are unchanged. Ditto sends your
            message, up to six recent exchanges and up to five relevant excerpts
            to a zero data retention model automatically. Your first search
            downloads a 30 MB model. Keep your recovery method safe. Ditto
            cannot recover your encrypted memories.
          </T>
        </p>
        <Button
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              await props.session.migrate(setProgress)
              if (disposed) return
              setEnabled(true)
              await client.invalidateQueries({ queryKey: ["sovereignStatus"] })
            })
          }
        >
          <T>Copy, verify and turn on automatic recall</T>
        </Button>
        <Show when={busy()}>
          <p role="status">
            <T>Checking memories</T> · {progress()}
          </p>
        </Show>
      </Show>
      <Show when={enabled()}>
        <p>
          <T>
            Sovereign Memory is on. Message Ditto as usual. Your unlocked device
            finds relevant memories automatically, in every conversation.
            Connected apps still save to Ditto's servers. Those memories are
            copied here when you open a chat. The cloud originals are not
            deleted.
          </T>
        </p>
        <div class="flex items-start justify-between gap-4">
          <div class="space-y-1">
            <p class="text-sm font-medium">
              <T>Better matches with Ditto's server</T>
            </p>
            <p id={orderId} class="text-sm text-muted-foreground">
              <T>
                Off by default. When on, this device sends your message and up
                to 20 excerpts it found to Ditto's server, which picks the best
                five. Ditto does not store them or share the rest with a model
                provider. This setting applies to this device only.
              </T>
            </p>
          </div>
          <Switch
            aria-label={t(msg("Better matches with Ditto's server"))}
            aria-describedby={orderId}
            checked={serverOrder()}
            disabled={busy()}
            onChange={(on: boolean) =>
              void run(async () => {
                const allowed = await props.session.serverOrder(on)
                if (!disposed) setServerOrder(allowed)
              })
            }
          />
        </div>
        <Button
          variant="outline"
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              setCopied(undefined)
              setRemoved([])
              setProgress(0)
              const result = await props.session.refresh(setProgress)
              if (disposed) return
              setCopied(result.copied)
              setRemoved(result.removedFromCloud)
            })
          }
        >
          <T>Check for changed memories</T>
        </Button>
        <Show when={busy()}>
          <p role="status">
            <T>Checking memories</T> · {progress()}
          </p>
        </Show>
        <Show when={copied() !== undefined && !busy()}>
          <p role="status">
            <T>Memories copied to your devices</T> · {copied()}
          </p>
        </Show>
        <Show when={removed().length && !busy()}>
          <p>
            <T>
              Memories you deleted from the cloud that your devices still have
            </T>{" "}
            · {removed().length}
          </p>
          <Button
            variant="outline"
            onClick={() =>
              void run(async () => {
                await props.session.forget(removed())
                if (!disposed) setRemoved([])
              })
            }
          >
            <T>Delete them from my devices too</T>
          </Button>
        </Show>
      </Show>
      <Show when={error()}>
        <p role="alert">
          <T>
            Unable to verify Sovereign Memory. Check your connection and unlock
            a trusted device.
          </T>
        </p>
        <Button variant="outline" onClick={() => void load()}>
          <T>Check again</T>
        </Button>
      </Show>
    </section>
  )
}
