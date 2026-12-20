import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { useMemoryFacts } from "@/hooks/useMemoryFacts"
import { SovereignFactsUnlock } from "./SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import ComposerFrame from "@/components/shell/ComposerFrame"
import { ComposerRichEditor } from "@/components/composer/ComposerRichEditor"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import type { privateSession } from "@/lib/sovereign/privateSession"

type Session = ReturnType<typeof privateSession>
export function SovereignConversation(props: {
  session: Session
  lock: () => void
}) {
  const t = useT()
  const [turns, setTurns] =
    createSignal<Awaited<ReturnType<Session["history"]>>>()
  const [pending, setPending] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  let editor: ComposerTextElement | undefined
  let end: HTMLDivElement | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  async function load() {
    setFailed(false)
    try {
      const rows = await props.session.history()
      if (!disposed) setTurns(rows)
    } catch {
      if (!disposed) setFailed(true)
    }
  }
  createEffect(
    () => props.session,
    () => {
      void load()
    }
  )
  createEffect(
    () => [turns(), pending()],
    () => {
      end?.scrollIntoView?.({ block: "nearest" })
    }
  )
  async function send() {
    const question = draft().trim()
    if (!question || pending() || !turns() || question.length > 1024) return
    setPending(question)
    setFailed(false)
    try {
      const rows = await props.session.ask(question)
      if (disposed) return
      setTurns(rows)
      setDraft("")
      if (editor) editor.value = ""
    } catch {
      if (!disposed) setFailed(true)
    } finally {
      if (!disposed) {
        setPending("")
        editor?.focus()
      }
    }
  }
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="mx-auto flex w-full max-w-3xl items-center justify-end gap-2 px-4 text-xs text-muted-foreground">
        <T>Sovereign Memory</T>
        <Button size="sm" variant="ghost" onClick={props.lock}>
          <T>Lock</T>
        </Button>
      </div>
      <div role="log" class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto w-full max-w-3xl space-y-5 px-4 py-5">
          <For each={turns()}>
            {(turn) => (
              <div class="message-pair space-y-4">
                <p class="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-3">
                  {turn.question}
                </p>
                <p class="whitespace-pre-wrap break-words leading-relaxed">
                  {turn.answer}
                </p>
              </div>
            )}
          </For>
          <Show when={pending()}>
            <p class="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-3">
              {pending()}
            </p>
            <p role="status">
              <T>Thinking…</T>
            </p>
          </Show>
          <div ref={end} />
        </div>
      </div>
      <div class="primary-compose-shell mx-auto w-full max-w-3xl p-3">
        <Show when={failed()}>
          <p role="alert">
            <T>
              Chat paused. Check this device’s connection and unlock status.
              Encrypted sync and a zero data retention model must be available.
            </T>
          </p>
          <Show when={!turns()}>
            <Button onClick={() => void load()}>
              <T>Try again</T>
            </Button>
          </Show>
        </Show>
        <Show
          when={turns()}
          fallback={
            <Show when={!failed()}>
              <p role="status">
                <T>Syncing messages…</T>
              </p>
            </Show>
          }
        >
          <Show when={draft().length > 1024}>
            <p role="alert">
              <T>Shorten this message to 1,024 characters.</T>
            </p>
          </Show>
          <ComposerFrame
            id="chat-composer"
            class="flex w-full items-end gap-2 rounded-3xl border border-border bg-background p-3"
          >
            <ComposerRichEditor
              ref={(el) => {
                editor = el
              }}
              class="max-h-48 min-w-0 flex-1 overflow-y-auto"
              placeholder={t(msg("Message Ditto"))}
              aria-label={t(msg("Message Ditto"))}
              disabled={!!pending()}
              isMobile={window.matchMedia("(pointer: coarse)").matches}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <Button
              disabled={!draft().trim() || draft().length > 1024 || !!pending()}
              onClick={() => void send()}
            >
              <T>Send</T>
            </Button>
          </ComposerFrame>
        </Show>
      </div>
    </div>
  )
}
export default function PrivateChat() {
  const facts = useMemoryFacts()
  return (
    <Show
      when={facts.recall?.()}
      keyed
      fallback={
        <div class="mx-auto w-full max-w-xl p-4">
          <p role="status">
            <T>Unlock Sovereign Memory on this device to continue chatting.</T>
          </p>
          <Show when={facts.locked()}>
            <SovereignFactsUnlock unlock={facts.unlock} />
          </Show>
        </div>
      }
    >
      {(session) => (
        <SovereignConversation session={session} lock={facts.lock} />
      )}
    </Show>
  )
}
