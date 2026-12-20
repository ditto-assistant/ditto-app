import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import type { privateSession } from "@/lib/sovereign/privateSession"

export function PrivateRecall(props: {
  session: Pick<ReturnType<typeof privateSession>, "read" | "migrate">
}) {
  const client = useQueryClient()

  const [enabled, setEnabled] = createSignal<boolean>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [progress, setProgress] = createSignal(0)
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
      setEnabled(await props.session.read())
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
      <Show when={enabled() === false}>
        <p class="text-sm text-muted-foreground">
          <T>
            Copy your Personal Space conversations and current facts into
            Sovereign Memory. This device will encrypt them, sync them and check
            the downloaded copy. Originals stay in the cloud. Shared Spaces are
            unchanged. Ditto sends your message, up to six recent exchanges and
            up to five relevant excerpts to a zero data retention model
            automatically. Your first search downloads a 30 MB model. Keep your
            recovery method safe. Ditto cannot recover your encrypted memories.
          </T>
        </p>
        <Button
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              await props.session.migrate(setProgress)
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
            finds relevant memories automatically.
          </T>
        </p>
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
