import { useNavigate, useParams } from "@solidjs/router"
import { Loader2 } from "lucide-solid"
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
import { OwnerAccountNotice } from "@/components/agents/OwnerAccountNotice"
import ChatScroller from "@/components/chat/ChatScroller"
import ChatMessage from "@/components/chat-message/ChatMessage"
import { BrandIcon } from "@/components/shell/Brand"
import ComposerFrame from "@/components/shell/ComposerFrame"
import "@/components/shell/app.css"
import "@/components/shell/ConnectorChat.css"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import {
  usePeerTalkAgent,
  usePeerTalkMessages,
  useSendPeerTalkMessage,
} from "@/hooks/usePeerTalk"
import { useAgentPublish } from "@/hooks/useAgentPublish"
import { useAuth } from "@/hooks/useAuth"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import type { ChatScrollController } from "@/lib/chat/scrollController"
import { latestQueryData, queryData } from "@/lib/queryData"

// Only mount for the owner. Talk quotes their own rate (zero), while
// publish settings hold the separate rate displayed on the share page.
function OwnerRate(props: { address: string }) {
  const publication = useAgentPublish(() =>
    props.address.replace(/^agent_/, "")
  )
  const publicFee = () => {
    const data = queryData(publication)
    return data?.available && data.settings?.public
      ? data.settings.public_fee
      : undefined
  }
  return (
    <>
      <Show when={publication.isError || publication.isRefetchError}>
        <T>Couldn’t load the public rate.</T>{" "}
      </Show>
      <Show
        when={
          !publication.isError && !publication.isRefetchError && publicFee()
        }
      >
        {(fee) => (
          <>
            <T>
              Public rate: <Var name="rate">{fee().fee_label}</Var> per message.
            </T>{" "}
          </>
        )}
      </Show>
      <T>As the owner, you pay no message fee. You still pay for the answer.</T>
    </>
  )
}

/** A send refusal the page explains in place instead of in a toast. */
type InlineSendProblem = Extract<
  PeerTalkFailure,
  "insufficient_credits" | "rate_limited" | "invalid" | "fee_changed"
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
  // It refreshes while the page is open; the last answer stands meanwhile, so
  // typing never waits for it.
  const agent = createMemo(() => latestQueryData(agentQuery)?.agent)
  const conversation = usePeerTalkMessages(handle, address, () => !!agent())
  const messages = createMemo(
    () => queryData(conversation.query)?.messages ?? ([] as PeerTalkMessage[])
  )
  const send = useSendPeerTalkMessage(handle, address)
  const { user } = useAuth()
  const avatar = useUserAvatar()
  // Labels the agent's rows with its own name instead of the viewer's agent.
  const responder = createMemo(() => {
    const current = agent()
    return current ? { id: current.address, name: current.name } : null
  })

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
  // Following the conversation needs no script: the shared ChatScroller is
  // column-reverse (src/lib/chat/scrollController.ts), so a reader at the
  // latest message stays there as answers land and a reader who scrolled up
  // is left alone. Only a send brings them back to the latest.
  let feedScroll: ChatScrollController | null = null
  const autoGrow = (el: HTMLTextAreaElement): void => {
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }

  const answering = () => !!waitingFor() && gaveUpOn() !== waitingFor()
  const stillWaiting = () => !!waitingFor() && gaveUpOn() === waitingFor()

  const tooLong = () => peerMessageBytes(draft()) > PEER_MESSAGE_MAX_BYTES
  const canSend = () =>
    !!draft().trim() && !sending() && !!agent() && !tooLong()

  const submit = async () => {
    const current = agent()
    if (!canSend() || !current) return
    const body = draft().trim()
    if (!pendingSend || pendingSend.body !== body) {
      pendingSend = { body, id: crypto.randomUUID() }
    }
    setSending(true)
    setProblem(null)
    // Sending brings the visitor back to the end of the conversation.
    feedScroll?.toLatest({ reason: "send" })
    try {
      await send.mutate({
        body,
        clientMessageID: pendingSend.id,
        maxFeeCredits: current.price.fee_credits,
      })
      pendingSend = null
      setDraft("")
      if (textarea) {
        textarea.value = ""
        autoGrow(textarea)
      }
    } catch (err) {
      const failure = peerTalkFailure(err)
      if (
        failure === "insufficient_credits" ||
        failure === "rate_limited" ||
        failure === "invalid"
      ) {
        setProblem(failure)
      } else if (failure === "fee_changed") {
        // Show the new price before the visitor can agree to it.
        await agentQuery.refetch()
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
            message={
              peerUsername(handle())
                ? t(
                    msg(
                      "Check the link and your signed-in account. Public agents require paid messaging on your account."
                    )
                  )
                : t(
                    msg(
                      "Check the link with the person who shared it. The username is missing."
                    )
                  )
            }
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
            // The same product shell, feed and composer as the rest of the
            // app (FB-120): ChatScroller + ChatMessage rows, and the composer
            // frame connected chats use. Only the header and the price line
            // are this page's own.
            <div class="product-shell peer-talk-shell">
              <section
                class="depth-surface peer-talk-surface"
                data-main-surface="peer-talk"
                aria-labelledby="peer-talk-name"
              >
                <header class="peer-talk-header">
                  <button
                    type="button"
                    class="peer-talk-back"
                    aria-label={t(msg("Back to Ditto"))}
                    onClick={() => navigate("/")}
                  >
                    <BrandIcon name="back" />
                  </button>
                  <span class="peer-talk-badge" aria-hidden="true">
                    <BrandIcon name="bot" />
                  </span>
                  <span class="peer-talk-heading">
                    <h1 id="peer-talk-name">{a().name}</h1>
                    <p class="peer-talk-meta">
                      <span data-testid="peer-talk-owner">
                        <Show when={a().own} fallback={a().handle}>
                          <T>Your agent</T>
                        </Show>
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span data-testid="peer-talk-price">
                        <Show
                          when={a().own}
                          fallback={
                            <>
                              <Show when={a().price.via === "friend"}>
                                <T>Friend rate:</T>{" "}
                              </Show>
                              <Show
                                when={a().price.fee_credits > 0}
                                fallback={<T>Free to message.</T>}
                              >
                                <T>
                                  <Var name="fee">{a().price.fee_label}</Var>{" "}
                                  per message.
                                </T>
                              </Show>{" "}
                              <Show
                                when={a().turn_deposit.fee_credits > 0}
                                fallback={
                                  <T>
                                    Your account also pays the answer's
                                    inference cost.
                                  </T>
                                }
                              >
                                <T>
                                  Plus the answer's inference cost: up to{" "}
                                  <Var name="deposit">
                                    {a().turn_deposit.fee_label}
                                  </Var>{" "}
                                  is held while it answers, and what isn't used
                                  comes back.
                                </T>
                              </Show>
                            </>
                          }
                        >
                          <OwnerRate address={a().address} />
                        </Show>
                      </span>
                    </p>
                  </span>
                </header>

                <ChatScroller
                  class="peer-talk-feed"
                  scrollViewClassName="messages-scroll-view peer-talk-scroll"
                  resetKey={`${handle()}/${address()}`}
                  isStreaming={answering()}
                  onController={(controller) => {
                    feedScroll = controller
                  }}
                  role="log"
                  aria-label={t(msg("Conversation"))}
                >
                  <div class="peer-talk-messages">
                    <Show when={a().description || a().shared_note.trim()}>
                      <div class="peer-talk-intro">
                        <Show when={a().description}>
                          <p class="peer-talk-description">{a().description}</p>
                        </Show>
                        <Show when={a().shared_note.trim()}>
                          <aside
                            class="peer-talk-shared"
                            aria-labelledby="peer-talk-shared-heading"
                            data-testid="peer-talk-shared-note"
                          >
                            <h2 id="peer-talk-shared-heading">
                              <Show
                                when={a().own}
                                fallback={
                                  <T>
                                    What <Var name="owner">{a().handle}</Var>{" "}
                                    chose to share
                                  </T>
                                }
                              >
                                <T>What you chose to share</T>
                              </Show>
                            </h2>
                            <p>{a().shared_note}</p>
                          </aside>
                        </Show>
                      </div>
                    </Show>
                    <Show when={messages().length === 0}>
                      <p class="peer-talk-empty">
                        <T>Say hello. The agent answers on its own.</T>
                      </p>
                    </Show>
                    <For each={messages()} keyed={(m) => m.message_id}>
                      {(m) => (
                        <div
                          class="message-pair"
                          data-message-id={m().message_id}
                          data-status={m().status}
                        >
                          <ChatMessage
                            content={m().body}
                            timestamp={m().sent_at}
                            isUser={m().direction === "sent"}
                            isLatestReply={
                              m().message_id === messages().at(-1)?.message_id
                            }
                            userAvatarSrc={avatar()}
                            actorUID={user()?.uid}
                            respondingAgent={responder()}
                            hideActions={{ delete: true, feedback: true }}
                            menuProps={{ id: m().message_id }}
                          />
                          <Switch>
                            <Match
                              when={
                                m().direction === "sent" &&
                                m().status === "failed"
                              }
                            >
                              <p class="peer-talk-note" role="status">
                                <T>The agent couldn't answer this message.</T>
                              </p>
                            </Match>
                            <Match
                              when={
                                m().direction === "sent" &&
                                m().status === "held"
                              }
                            >
                              <p class="peer-talk-note" role="status">
                                <T>
                                  This message was held, so the agent didn't
                                  answer it.
                                </T>
                              </p>
                            </Match>
                          </Switch>
                        </div>
                      )}
                    </For>
                    <Show when={answering()}>
                      <p
                        class="connector-typing peer-talk-answering"
                        role="status"
                        aria-live="polite"
                        data-testid="peer-talk-answering"
                      >
                        <span class="connector-typing-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        <T>
                          <Var name="agent">{a().name}</Var> is answering…
                        </T>
                      </p>
                    </Show>
                    <Show when={stillWaiting()}>
                      <div class="peer-talk-note peer-talk-waiting">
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
                      </div>
                    </Show>
                  </div>
                </ChatScroller>

                <form
                  class="connector-composer peer-talk-composer"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void submit()
                  }}
                >
                  <Show when={!a().own && a().owner_account_answers !== false}>
                    <OwnerAccountNotice class="px-2 pb-2" />
                  </Show>
                  <Show when={problem()}>
                    {(p) => (
                      <div
                        role="alert"
                        class="peer-talk-problem"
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
                                You're sending messages quickly. Wait a moment,
                                then send again.
                              </T>
                            </span>
                          </Match>
                          <Match when={p() === "fee_changed"}>
                            <span class="min-w-0">
                              <T>
                                The price of this agent went up, so your message
                                wasn't sent. Check the new price above, then
                                send again.
                              </T>
                            </span>
                          </Match>
                          <Match when={p() === "invalid"}>
                            <span class="min-w-0">
                              <T>
                                This message can't be sent. Shorten it or change
                                it, then send again.
                              </T>
                            </span>
                          </Match>
                        </Switch>
                      </div>
                    )}
                  </Show>
                  <Show when={tooLong()}>
                    <p
                      id="peer-talk-hint"
                      class="peer-talk-problem-text"
                      role="status"
                    >
                      <T>This message is too long to send.</T>
                    </p>
                  </Show>
                  <ComposerFrame class="connector-composer-row">
                    <div class="connector-composer-fieldwrap">
                      <textarea
                        id="peer-talk-input"
                        ref={(el) => (textarea = el)}
                        rows={1}
                        class="connector-composer-field"
                        placeholder={t(msg("Write a message"))}
                        aria-label={t(msg("Message"))}
                        aria-invalid={tooLong() ? "true" : undefined}
                        aria-describedby={
                          tooLong() ? "peer-talk-hint" : undefined
                        }
                        disabled={sending()}
                        onInput={(e) => {
                          setDraft(e.currentTarget.value)
                          if (problem() === "invalid") setProblem(null)
                          autoGrow(e.currentTarget)
                        }}
                        onKeyDown={(e) => {
                          // isComposing: Enter confirms an IME candidate and
                          // must not send, as in every other composer.
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.isComposing
                          ) {
                            e.preventDefault()
                            void submit()
                          }
                        }}
                      />
                    </div>
                    <button
                      type="submit"
                      class="connector-composer-send"
                      disabled={!canSend()}
                      aria-label={t(msg("Send message"))}
                      data-testid="peer-talk-send"
                    >
                      <Show
                        when={sending()}
                        fallback={<BrandIcon name="send" />}
                      >
                        <Loader2
                          size={18}
                          class="animate-spin"
                          aria-hidden="true"
                        />
                      </Show>
                    </button>
                  </ComposerFrame>
                </form>
              </section>
            </div>
          )}
        </Match>
      </Switch>
    </main>
  )
}
