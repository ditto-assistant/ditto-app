import { useNavigate, useParams } from "@solidjs/router"
import { Bot, Loader2, Send } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  awaitingPeerAnswer,
  DEFAULT_PEER_ADDRESS,
  PEER_MESSAGE_MAX_BYTES,
  PEER_TALK_POLL_CAP_MS,
  peerMessageBytes,
  peerTalkFailure,
  type PeerTalkFailure,
  type PeerTalkMessage,
  peerUsername,
} from "@/api/peerTalk"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import {
  usePeerTalkAgent,
  usePeerTalkMessages,
  useSendPeerTalkMessage,
} from "@/hooks/usePeerTalk"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"

/** A send refusal the page explains in place instead of in a toast. */
type InlineSendProblem = Extract<
  PeerTalkFailure,
  "insufficient_credits" | "rate_limited" | "invalid"
>

/**
 * "Talk to this agent" (DITTO-2183): the page a share page's Talk link opens,
 * `/talk/@username/<address>`. The visitor's messages go to another account's
 * published agent; their account pays the agent's price per message, and a
 * turn deposit is held while the agent answers and trued up afterwards.
 */
export default function PeerTalk() {
  const t = useT()
  const navigate = useNavigate()
  const params = useParams<{ handle: string; address?: string }>()
  const handle = () => params.handle ?? ""
  const address = () => params.address || DEFAULT_PEER_ADDRESS

  const agentQuery = usePeerTalkAgent(handle, address)
  const agent = createMemo(() => queryData(agentQuery)?.agent)
  const conversation = usePeerTalkMessages(handle, address, () => !!agent())
  const messages = createMemo(
    () => queryData(conversation.query)?.messages ?? ([] as PeerTalkMessage[])
  )
  const send = useSendPeerTalkMessage(handle, address)

  const [draft, setDraft] = createSignal("")
  const [sending, setSending] = createSignal(false)
  const [problem, setProblem] = createSignal<InlineSendProblem | null>(null)
  // One id per message, kept until it is accepted: a retry of the same text
  // reuses it, so the backend charges and delivers it once.
  let pendingSend: { body: string; id: string } | null = null
  let textarea: HTMLTextAreaElement | undefined

  // The message the agent is answering, if any, and whether the page has
  // stopped waiting for it (three minutes, as the poll does).
  const waitingFor = createMemo(() => {
    const list = messages()
    return awaitingPeerAnswer(list) ? list.at(-1)?.message_id : undefined
  })
  const [gaveUpOn, setGaveUpOn] = createSignal<string | undefined>()
  createEffect(
    () => waitingFor(),
    (id) => {
      if (!id) return
      const timer = setTimeout(() => setGaveUpOn(id), PEER_TALK_POLL_CAP_MS)
      return () => clearTimeout(timer)
    }
  )
  // The conversation follows its newest message, and an answer as it lands,
  // unless the visitor has scrolled up to read an earlier one.
  let list: HTMLOListElement | undefined
  let followLatest = true
  const onListScroll = () => {
    if (!list) return
    followLatest = list.scrollHeight - list.scrollTop - list.clientHeight < 48
  }
  createEffect(
    () => {
      const last = messages().at(-1)
      return last
        ? `${messages().length}:${last.message_id}:${last.status}`
        : ""
    },
    (key) => {
      if (!key || !followLatest) return
      // The list renders the new row after this effect; scroll once it has.
      queueMicrotask(() => {
        if (list) list.scrollTop = list.scrollHeight
      })
    }
  )

  const answering = () => !!waitingFor() && gaveUpOn() !== waitingFor()
  const stillWaiting = () => !!waitingFor() && gaveUpOn() === waitingFor()

  const tooLong = () => peerMessageBytes(draft()) > PEER_MESSAGE_MAX_BYTES
  const canSend = () =>
    !!draft().trim() && !sending() && !!agent() && !tooLong()

  const submit = async () => {
    if (!canSend()) return
    const body = draft().trim()
    if (!pendingSend || pendingSend.body !== body) {
      pendingSend = { body, id: crypto.randomUUID() }
    }
    setSending(true)
    setProblem(null)
    // Sending brings the visitor back to the end of the conversation.
    followLatest = true
    try {
      await send.mutate({ body, clientMessageID: pendingSend.id })
      pendingSend = null
      setDraft("")
      if (textarea) textarea.value = ""
    } catch (err) {
      const failure = peerTalkFailure(err)
      if (
        failure === "insufficient_credits" ||
        failure === "rate_limited" ||
        failure === "invalid"
      ) {
        setProblem(failure)
      } else {
        notifyError(err, t, {
          operation: t(msg("Couldn't send your message")),
          where: "Talk to an agent",
          onRetry: () => void submit(),
        })
      }
    } finally {
      setSending(false)
    }
  }

  // A link with no username names no agent: the lookup never runs, so say
  // it is unavailable instead of loading forever.
  const loadFailure = () =>
    !peerUsername(handle())
      ? ("unavailable" as const)
      : agentQuery.isError && !agent()
        ? peerTalkFailure(agentQuery.error)
        : null
  const loadError = () =>
    agentQuery.isError
      ? toUserFacingError(agentQuery.error, t, {
          operation: t(msg("Couldn't open this agent")),
        })
      : undefined

  return (
    <main class="flex min-h-[80vh] w-full min-w-0 justify-center bg-background px-4 py-6 sm:py-8">
      <Switch>
        <Match when={loadFailure() === "unavailable"}>
          <ErrorState
            title={t(msg("This agent isn't available"))}
            message={t(
              msg(
                "Check the link with the person who shared it, or try again later."
              )
            )}
          />
        </Match>
        <Match when={loadFailure() === "inbox_disabled"}>
          <ErrorState
            title={t(msg("Messaging agents isn't on for your account yet"))}
            message={t(
              msg("When it is, this link will open the agent's conversation.")
            )}
          />
        </Match>
        <Match when={loadFailure() && loadError()}>
          {(err) => (
            <ErrorState
              title={err().title}
              message={err().message}
              onRetry={() => void agentQuery.refetch()}
            />
          )}
        </Match>
        <Match when={!agent()}>
          <div
            class="flex items-center gap-2 text-muted-foreground"
            role="status"
          >
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Opening the agent…</T>
          </div>
        </Match>
        <Match when={agent()}>
          {(a) => (
            <section
              class="flex w-full min-w-0 max-w-2xl flex-col gap-5 rounded-xl border border-border bg-card p-4 sm:p-6"
              aria-labelledby="peer-talk-name"
            >
              <header class="flex min-w-0 flex-col gap-3">
                <div class="flex min-w-0 items-center gap-3">
                  <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
                    <Bot class="h-5 w-5 text-primary" />
                  </div>
                  <div class="min-w-0">
                    <h1
                      id="peer-talk-name"
                      class="truncate text-xl font-semibold"
                    >
                      {a().name}
                    </h1>
                    <p
                      class="truncate text-sm text-muted-foreground"
                      data-testid="peer-talk-owner"
                    >
                      {a().handle}
                    </p>
                  </div>
                </div>
                <Show when={a().description}>
                  <p class="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                    {a().description}
                  </p>
                </Show>
                <Show when={a().shared_note.trim()}>
                  <aside
                    class="rounded-lg border border-border bg-muted/40 p-3"
                    aria-labelledby="peer-talk-shared-heading"
                    data-testid="peer-talk-shared-note"
                  >
                    <h2
                      id="peer-talk-shared-heading"
                      class="text-sm font-medium"
                    >
                      <T>
                        What <Var name="owner">{a().handle}</Var> chose to share
                      </T>
                    </h2>
                    <p class="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                      {a().shared_note}
                    </p>
                  </aside>
                </Show>
                <div
                  class="rounded-lg border border-border p-3 text-sm"
                  data-testid="peer-talk-price"
                >
                  <p class="break-words font-medium">
                    <Show
                      when={a().price.fee_credits > 0}
                      fallback={<T>Free to message</T>}
                    >
                      <T>
                        <Var name="fee">{a().price.fee_label}</Var> per message
                      </T>
                    </Show>
                  </p>
                  <p class="mt-1 break-words text-muted-foreground">
                    <Show
                      when={a().turn_deposit.fee_credits > 0}
                      fallback={
                        <T>
                          Your account also pays the answer's inference cost.
                        </T>
                      }
                    >
                      <T>
                        Plus the answer's inference cost: up to{" "}
                        <Var name="deposit">{a().turn_deposit.fee_label}</Var>{" "}
                        is held while it answers, and what isn't used comes
                        back.
                      </T>
                    </Show>
                  </p>
                </div>
              </header>

              <ol
                ref={(el) => (list = el)}
                onScroll={onListScroll}
                class="flex max-h-[55vh] min-h-40 min-w-0 flex-col gap-3 overflow-y-auto"
                aria-live="polite"
                aria-label={t(msg("Conversation"))}
              >
                <Show when={messages().length === 0}>
                  <li class="py-8 text-center text-sm text-muted-foreground">
                    <T>Say hello. The agent answers on its own.</T>
                  </li>
                </Show>
                <For each={messages()} keyed={(m) => m.message_id}>
                  {(m) => (
                    <li
                      class={cn(
                        "max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm",
                        m().direction === "sent"
                          ? "self-end bg-primary text-primary-foreground"
                          : "self-start bg-muted text-foreground"
                      )}
                      data-status={m().status}
                    >
                      {m().body}
                      <Switch>
                        <Match
                          when={
                            m().direction === "sent" && m().status === "failed"
                          }
                        >
                          <div class="mt-1 text-xs opacity-80">
                            <T>The agent couldn't answer this message.</T>
                          </div>
                        </Match>
                        <Match
                          when={
                            m().direction === "sent" && m().status === "held"
                          }
                        >
                          <div class="mt-1 text-xs opacity-80">
                            <T>
                              This message was held, so the agent didn't answer
                              it.
                            </T>
                          </div>
                        </Match>
                      </Switch>
                    </li>
                  )}
                </For>
                <Show when={answering()}>
                  <li
                    class="flex items-center gap-2 self-start text-sm text-muted-foreground"
                    role="status"
                    data-testid="peer-talk-answering"
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>
                      <Var name="agent">{a().name}</Var> is answering…
                    </T>
                  </li>
                </Show>
                <Show when={stillWaiting()}>
                  <li class="flex flex-wrap items-center gap-2 self-start text-sm text-muted-foreground">
                    <T>No answer yet. It can take a while.</T>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setGaveUpOn(undefined)
                        conversation.resume()
                      }}
                    >
                      <T>Check again</T>
                    </Button>
                  </li>
                </Show>
              </ol>

              <Show when={problem()}>
                {(p) => (
                  <div
                    role="alert"
                    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
                    data-testid="peer-talk-problem"
                  >
                    <Switch>
                      <Match when={p() === "insufficient_credits"}>
                        <span class="min-w-0">
                          <T>
                            You need more credits to send this message. Your
                            draft is kept.
                          </T>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => navigate("/settings/usage")}
                        >
                          <T>Add credits</T>
                        </Button>
                      </Match>
                      <Match when={p() === "rate_limited"}>
                        <span class="min-w-0">
                          <T>
                            You're sending messages quickly. Wait a moment, then
                            send again.
                          </T>
                        </span>
                      </Match>
                      <Match when={p() === "invalid"}>
                        <span class="min-w-0">
                          <T>
                            This message can't be sent. Shorten it or change it,
                            then send again.
                          </T>
                        </span>
                      </Match>
                    </Switch>
                  </div>
                )}
              </Show>

              <form
                class="flex min-w-0 flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void submit()
                }}
              >
                <label class="sr-only" for="peer-talk-input">
                  <T>Message</T>
                </label>
                <textarea
                  id="peer-talk-input"
                  ref={(el) => (textarea = el)}
                  rows={3}
                  class="w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-primary md:text-sm"
                  placeholder={t(msg("Write a message"))}
                  aria-invalid={tooLong() ? "true" : undefined}
                  aria-describedby="peer-talk-hint"
                  disabled={sending()}
                  onInput={(e) => {
                    setDraft(e.currentTarget.value)
                    if (problem() === "invalid") setProblem(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                      e.preventDefault()
                      void submit()
                    }
                  }}
                />
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <span
                    id="peer-talk-hint"
                    class={cn(
                      "min-w-0 text-xs",
                      tooLong() ? "text-destructive" : "text-muted-foreground"
                    )}
                  >
                    <Show
                      when={!tooLong()}
                      fallback={<T>This message is too long to send.</T>}
                    >
                      <T>Enter sends, Shift+Enter adds a line.</T>
                    </Show>
                  </span>
                  <Button
                    type="submit"
                    disabled={!canSend()}
                    data-testid="peer-talk-send"
                  >
                    <Show
                      when={sending()}
                      fallback={<Send class="mr-2 h-4 w-4" />}
                    >
                      <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                    </Show>
                    <T>Send</T>
                  </Button>
                </div>
              </form>
            </section>
          )}
        </Match>
      </Switch>
    </main>
  )
}
