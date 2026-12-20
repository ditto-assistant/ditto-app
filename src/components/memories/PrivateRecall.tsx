import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import type { privateSession } from "@/lib/sovereign/privateSession"
import type { Passage } from "@/lib/sovereign/privateRecall"

export function PrivateRecall(props: {
  session: ReturnType<typeof privateSession>
}) {
  const client = useQueryClient()
  const t = useT()
  const [enabled, setEnabled] = createSignal<boolean>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [progress, setProgress] = createSignal(0)
  const [question, setQuestion] = createSignal("")
  const [matches, setMatches] = createSignal<Passage[]>()
  const [answer, setAnswer] = createSignal("")
  let disposed = false
  onCleanup(() => {
    disposed = true
    setQuestion("")
    setMatches(undefined)
    setAnswer("")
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
        <T>Private chat</T>
      </h3>
      <Show when={enabled() === false}>
        <p class="text-sm text-muted-foreground">
          <T>
            Copy your Personal Space conversations and current facts into
            Sovereign Memory. This device will encrypt them, sync them and check
            the downloaded copy. When verification finishes, regular Personal
            Space chat pauses. Originals stay in the cloud. Shared Spaces are
            unchanged.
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
          <T>Copy, verify and switch to private chat</T>
        </Button>
        <Show when={busy()}>
          <p role="status">
            <T>Checking memories</T> · {progress()}
          </p>
        </Show>
      </Show>
      <Show when={enabled()}>
        <p class="text-sm text-muted-foreground">
          <T>
            Search runs on this device. The first search downloads a 30 MB
            model. Review what you share. Ditto sends your question and selected
            excerpts through its server to a zero data retention model. Each
            question starts fresh.
          </T>
        </p>
        <textarea
          class="block w-full rounded-lg border border-border bg-background p-3"
          rows={3}
          maxlength={1024}
          autocomplete="off"
          spellcheck={false}
          disabled={busy()}
          aria-label={t(msg("Private question"))}
          placeholder={t(msg("Ask about your memories"))}
          value={question()}
          onInput={(e) => {
            setQuestion(e.currentTarget.value)
            setMatches(undefined)
            setAnswer("")
          }}
        />
        <Button
          variant="outline"
          disabled={busy() || !question().trim()}
          onClick={() =>
            void run(async () => {
              setAnswer("")
              setMatches(await props.session.search(question()))
            })
          }
        >
          <T>Find relevant memories</T>
        </Button>
        <Show when={matches()}>
          <For
            each={matches()}
            fallback={
              <p>
                <T>No excerpts selected. Only your question will be sent.</T>
              </p>
            }
          >
            {(hit) => (
              <div class="space-y-2 rounded-lg border border-border p-3">
                <p class="whitespace-pre-wrap break-words text-sm">
                  {hit.text}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy()}
                  onClick={() => setMatches((v) => v?.filter((p) => p !== hit))}
                >
                  <T>Exclude</T>
                </Button>
              </div>
            )}
          </For>
          <Button
            disabled={busy()}
            onClick={() =>
              void run(async () => {
                setAnswer(await props.session.ask(question(), matches() ?? []))
              })
            }
          >
            <T>Send to ZDR model</T>
          </Button>
        </Show>
        <Show when={answer()}>
          <p class="whitespace-pre-wrap break-words" role="status">
            {answer()}
          </p>
        </Show>
      </Show>
      <Show when={error()}>
        <p role="alert">
          <T>
            Private chat paused. Check your connection and unlock a trusted
            device. Sync, the local search model and a zero data retention model
            must be available. No ordinary chat was started.
          </T>
        </p>
        <Button variant="outline" onClick={() => void load()}>
          <T>Check again</T>
        </Button>
      </Show>
    </section>
  )
}
