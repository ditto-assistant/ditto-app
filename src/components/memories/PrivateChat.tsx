import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { useMemoryFacts } from "@/hooks/useMemoryFacts"
import { SovereignFactsUnlock } from "./SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import ComposerFrame from "@/components/shell/ComposerFrame"
import { ComposerRichEditor } from "@/components/composer/ComposerRichEditor"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import {
  LocalModelUnavailableError,
  type privateSession,
} from "@/lib/sovereign/privateSession"

import {
  ApprovalRequired,
  checkPairedDesktop,
  DesktopPaused,
  pairedDevices,
  pairedSession,
} from "@/lib/sovereign/pairedRecall"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import { sovereignPlatform } from "@/hooks/useSovereignMemory"
import { DittoBackendError } from "@/types/errors"
type Session = Pick<ReturnType<typeof privateSession>, "ask" | "history">
/** What a person can do about a failed chat: check this device, wait for the
 * model provider, look at the paired desktop, or fix the local model runtime. */
type Failure =
  | "device"
  | "provider"
  | "desktop"
  | "local_model"
  | "local_desktop_required"
  | "local_context"
  | "local_failed"
  | "local_empty"
// No provider that keeps nothing: found while asking, or in the check before it.
const NO_PROVIDER = ["private_answer_unavailable", "sovereign_model_not_zdr"]
function failureOf(error: unknown): Failure {
  if (error instanceof LocalModelUnavailableError) {
    switch (error.code) {
      case "sovereign_local_desktop_required":
        return "local_desktop_required"
      case "sovereign_local_context_exceeded":
        return "local_context"
      case "sovereign_local_model_failed":
        return "local_failed"
      case "sovereign_local_empty_answer":
        return "local_empty"
      default:
        return "local_model"
    }
  }
  if (error instanceof DesktopPaused) return "desktop"
  const code = error instanceof DittoBackendError ? error.payload.code : ""
  return code && NO_PROVIDER.includes(code) ? "provider" : "device"
}
export function SovereignConversation(props: {
  thread?: string
  remote?: boolean
  session: Session
  lock: () => void
}) {
  const t = useT()
  const [turns, setTurns] =
    createSignal<Awaited<ReturnType<Session["history"]>>>()
  const [approval, setApproval] = createSignal("")
  const [pending, setPending] = createSignal("")
  // The exchange being saved. It stays on screen if saving fails.
  const [latest, setLatest] = createSignal<{
    question: string
    answer: string
  }>()
  const [draft, setDraft] = createSignal("")
  const [failure, setFailure] = createSignal<Failure>()
  let editor: ComposerTextElement | undefined
  let end: HTMLDivElement | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  async function load() {
    setFailure(undefined)
    try {
      const rows = await props.session.history(props.thread ?? "main")
      if (!disposed) setTurns(rows)
    } catch {
      if (!disposed) setFailure("device")
    }
  }
  createEffect(
    () => props.session,
    () => {
      void load()
    }
  )
  createEffect(
    () => [turns(), pending(), latest()],
    () => {
      end?.scrollIntoView?.({ block: "nearest" })
    }
  )
  async function send(approved?: string) {
    if (approval() && approved !== approval()) return
    const question = draft().trim()
    if (!question || pending() || !turns() || question.length > 1024) return
    setApproval("")
    setPending(question)
    setLatest(undefined)
    setFailure(undefined)
    try {
      const rows = await props.session.ask(
        question,
        props.thread ?? "main",
        approved,
        () => !disposed,
        (answer) => {
          if (!disposed) setLatest({ question, answer })
        }
      )
      if (disposed) return
      setTurns(rows)
      setLatest(undefined)
      setDraft("")
      if (editor) editor.value = ""
    } catch (error) {
      if (!disposed) {
        if (error instanceof ApprovalRequired) setApproval(error.query)
        else setFailure(failureOf(error))
      }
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
          <Show when={props.remote} fallback={<T>Lock</T>}>
            <T>Disconnect</T>
          </Show>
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
          <Show when={latest()?.question ?? pending()}>
            {(question) => (
              <div class="message-pair space-y-4">
                <p class="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-3">
                  {question()}
                </p>
                <Show
                  when={latest()}
                  fallback={
                    <p role="status">
                      <T>Thinking…</T>
                    </p>
                  }
                >
                  {(turn) => (
                    <p class="whitespace-pre-wrap break-words leading-relaxed">
                      {turn().answer}
                    </p>
                  )}
                </Show>
              </div>
            )}
          </Show>
          <div ref={end} />
        </div>
      </div>
      <div class="primary-compose-shell mx-auto w-full max-w-3xl p-3">
        <Show when={failure() === "local_model"}>
          <p role="alert">
            <T>
              Your local model runtime is not running. Start a downloaded local
              model in Settings under Sovereign Memory, then send again. Ditto
              never falls back to cloud models in local mode.
            </T>
          </p>
        </Show>
        <Show when={failure() === "local_desktop_required"}>
          <p role="alert">
            <T>
              Local model answers require a compatible Ditto Desktop app. Open
              or update Ditto Desktop on this device, then send again. Ditto
              never falls back to cloud models in local mode.
            </T>
          </p>
        </Show>
        <Show when={failure() === "local_context"}>
          <p role="alert">
            <T>
              This conversation exceeded your local model’s context limit. Start
              a new thread or shorten your message, then send again. Ditto never
              falls back to cloud models in local mode.
            </T>
          </p>
        </Show>
        <Show when={failure() === "local_failed"}>
          <p role="alert">
            <T>
              Your local model returned an error while answering. Check the
              local model runtime in Settings under Sovereign Memory and try
              again. Ditto never falls back to cloud models in local mode.
            </T>
          </p>
        </Show>
        <Show when={failure() === "local_empty"}>
          <p role="alert">
            <T>
              Your local model returned an empty reply. Try sending your message
              again or switch local models in Settings under Sovereign Memory.
              Ditto never falls back to cloud models in local mode.
            </T>
          </p>
        </Show>
        <Show when={failure() === "desktop"}>
          <p role="alert">
            <T>
              Your desktop received this message but could not answer. On the
              desktop, check that Sovereign Memory chat is open, unlocked and
              online, then send again.
            </T>
          </p>
        </Show>
        <Show when={failure() === "device" || failure() === "provider"}>
          <p role="alert">
            <Show
              when={failure() === "provider"}
              fallback={
                <T>
                  Chat paused. Check this device’s connection and unlock status.
                  Encrypted sync and a zero data retention model must be
                  available.
                </T>
              }
            >
              <T>
                Private chat can’t answer right now. It only uses a provider
                that keeps nothing you send, and never switches to another one.
                Try again in a few minutes.
              </T>
            </Show>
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
            <Show when={!failure()}>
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
          <Show when={approval()}>
            <div role="alert" class="space-y-2 rounded-xl border p-3">
              <T>
                Share this exact query with Ditto’s web search provider? It may
                contain private information.
              </T>
              <bdi class="block whitespace-pre-wrap break-words">
                {approval()}
              </bdi>
              <Button onClick={() => setApproval("")}>
                <T>Cancel</T>
              </Button>
              <Button onClick={() => void send(approval())}>
                <T>Share once</T>
              </Button>
            </div>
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
              onInput={(e) => {
                setApproval("")
                setDraft(e.currentTarget.value)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <Button
              disabled={
                !!approval() ||
                !draft().trim() ||
                draft().length > 1024 ||
                !!pending()
              }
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
type Relay = ReturnType<typeof privateSession>["relay"]
function DesktopControl(props: { relay: Relay }) {
  const [settings, setSettings] =
    createSignal<Awaited<ReturnType<Relay["settings"]>>>()
  const [failed, setFailed] = createSignal(false)
  const [stopped, setStopped] = createSignal(false)
  let disposed = false
  let controller: AbortController | undefined
  onCleanup(() => {
    disposed = true
    controller?.abort()
  })
  async function refresh(peers?: string[]) {
    controller?.abort()
    const head = settings()?.head
    setSettings(undefined)
    setFailed(false)
    setStopped(false)
    try {
      const next = await props.relay.settings(
        peers && head ? { peers, head } : undefined
      )
      if (disposed) return
      setSettings(next)
      if (next.allowed.length) {
        const listening = new AbortController()
        controller = listening
        props.relay.listen(next.device, listening.signal).catch(() => {
          if (!disposed && controller === listening) setStopped(true)
        })
      }
    } catch {
      if (!disposed) setFailed(true)
    }
  }
  createEffect(
    () => props.relay,
    () => {
      void refresh()
    }
  )
  return (
    <details class="mx-auto w-full max-w-3xl p-2 text-sm">
      <summary>
        <T>Paired device access</T>
      </summary>
      <p>
        <T>
          Allow a paired device to ask questions and receive answers while this
          chat is open and unlocked. Changes to paired devices require approval
          again.
        </T>
      </p>
      <Show when={failed()}>
        <p role="alert">
          <T>
            Access paused. Lock this device and reconnect to check permissions.
          </T>
        </p>
      </Show>
      <Show when={stopped()}>
        <p role="alert">
          <T>
            Paired devices can’t reach this desktop. Check that you are signed
            in and your plan is active.
          </T>
        </p>
        <Button size="sm" onClick={() => void refresh()}>
          <T>Try again</T>
        </Button>
      </Show>
      <Show when={settings()} keyed>
        {(s) => (
          <>
            <p>
              <T>This desktop</T> · {s.device}
            </p>
            <For each={s.peers}>
              {(id) => (
                <div>
                  {id}{" "}
                  <Button
                    size="sm"
                    onClick={() =>
                      void refresh(
                        s.allowed.includes(id)
                          ? s.allowed.filter((x) => x !== id)
                          : [...s.allowed, id]
                      )
                    }
                  >
                    <Show
                      when={s.allowed.includes(id)}
                      fallback={<T>Allow access</T>}
                    >
                      <T>Stop access</T>
                    </Show>
                  </Button>
                </div>
              )}
            </For>
          </>
        )}
      </Show>
    </details>
  )
}
function LockedChat(props: {
  uid: string
  thread: string
  children: import("@solidjs/web").JSX.Element
}) {
  const [devices, setDevices] =
    createSignal<Awaited<ReturnType<typeof pairedDevices>>>()
  const [selected, setSelected] = createSignal<string>()
  const [available, setAvailable] = createSignal<string[]>([])
  const [checking, setChecking] = createSignal(false)
  const uid = props.uid
  let disposed = false
  const ctx = {
    uid,
    store: createBrowserDeviceStore(),
    transport: sovereignHttpTransport,
    current: () => !disposed && uid === props.uid,
  }
  let probe: AbortController | undefined
  onCleanup(() => {
    disposed = true
    probe?.abort()
  })
  async function discover() {
    probe?.abort()
    const controller = new AbortController()
    probe = controller
    const { signal } = controller
    setChecking(true)
    setAvailable([])
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      const d = await pairedDevices(ctx)
      if (signal.aborted || !ctx.current()) return
      setDevices(d)
      await Promise.allSettled(
        d.peers.map(async (id) => {
          await checkPairedDesktop(ctx, id, signal)
          if (!signal.aborted && ctx.current()) {
            setAvailable((prev) => [...prev, id])
            if (d.peers.length === 1) setSelected(id)
          }
        })
      )
    } catch {
      // Device may not have paired yet. Keep local unlock available.
    } finally {
      clearTimeout(timer)
      if (!disposed && probe === controller) setChecking(false)
    }
  }
  createEffect(
    () => uid,
    () => {
      void discover()
    }
  )
  return (
    <Show
      when={selected()}
      keyed
      fallback={
        <div class="mx-auto w-full max-w-xl p-4">
          <Show when={devices()} keyed>
            {(d) => (
              <>
                <p>
                  <T>This device</T> · {d.device}
                </p>
                <Show when={d.peers.length}>
                  <Show
                    when={checking()}
                    fallback={
                      <Button onClick={() => void discover()}>
                        <T>Check again</T>
                      </Button>
                    }
                  >
                    <p role="status">
                      <T>Looking for an unlocked desktop…</T>
                    </p>
                  </Show>
                  <Show
                    when={available().length}
                    fallback={
                      <Show when={!checking()}>
                        <p role="status">
                          <T>
                            On your desktop, open Sovereign Memory chat, unlock
                            it and allow this device under Paired device access.
                          </T>
                        </p>
                      </Show>
                    }
                  >
                    <p>
                      <T>
                        Choose the desktop that allowed this device. Only
                        messages sent here will appear on this screen.
                      </T>
                    </p>
                    <For each={available()}>
                      {(id) => (
                        <Button onClick={() => setSelected(id)}>
                          <T>Use paired device</T> · {id}
                        </Button>
                      )}
                    </For>
                  </Show>
                </Show>
              </>
            )}
          </Show>
          {props.children}
        </div>
      }
    >
      {(id) => (
        <Show when={props.thread} keyed>
          {(thread) => {
            const controller = new AbortController()
            onCleanup(() => controller.abort())
            const session = pairedSession(ctx, id, controller.signal)
            return (
              <SovereignConversation
                remote
                thread={thread}
                session={session}
                lock={() => setSelected(undefined)}
              />
            )
          }}
        </Show>
      )}
    </Show>
  )
}
export default function PrivateChat(props: { uid: string; thread: string }) {
  const facts = useMemoryFacts()
  return (
    <Show
      when={facts.recall?.()}
      keyed
      fallback={
        <Show when={props.uid} keyed>
          {(uid) => (
            <LockedChat uid={uid} thread={props.thread}>
              <p role="status">
                <T>You can also unlock Sovereign Memory on this device.</T>
              </p>
              <Show when={facts.locked()}>
                <SovereignFactsUnlock unlock={facts.unlock} />
              </Show>
            </LockedChat>
          )}
        </Show>
      }
    >
      {(session) => (
        <>
          <Show when={sovereignPlatform() === "desktop"}>
            <DesktopControl relay={session.relay} />
          </Show>
          <Show when={props.thread} keyed>
            {(thread) => (
              <SovereignConversation
                thread={thread}
                session={session}
                lock={facts.lock}
              />
            )}
          </Show>
        </>
      )}
    </Show>
  )
}
