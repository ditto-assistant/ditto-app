import { useParams } from "@solidjs/router"
import { Bot, Loader2, Send } from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { awaitingPeerAnswer, type PeerTalkMessage } from "@/api/peerTalk"
import ErrorState from "@/components/ui/ErrorState"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  usePeerTalkAgent,
  usePeerTalkMessages,
  useSendPeerTalkMessage,
} from "@/hooks/usePeerTalk"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors/notifyError"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"

/**
 * "Talk to this agent" (DITTO-2183): the page a share page's link opens. The
 * visitor's messages go to another account's agent through the peer inbox;
 * their account pays the agent's price per message plus the answer.
 */
export default function PeerTalk() {
  const t = useT()
  const params = useParams<{ handle: string; address: string }>()
  const handle = () => params.handle ?? ""
  const address = () => params.address ?? "agent_main"

  const agentQuery = usePeerTalkAgent(handle, address)
  const agent = createMemo(() => queryData(agentQuery)?.agent)
  const messagesQuery = usePeerTalkMessages(handle, address, () => !!agent())
  const messages = createMemo(
    () => queryData(messagesQuery)?.messages ?? ([] as PeerTalkMessage[])
  )
  const answering = createMemo(() => awaitingPeerAnswer(messages()))
  const send = useSendPeerTalkMessage(handle, address)

  const [draft, setDraft] = createSignal("")
  const [sending, setSending] = createSignal(false)
  let textarea: HTMLTextAreaElement | undefined

  const price = () => agent()?.price
  const free = () => (price()?.fee_credits ?? 0) === 0
  const canSend = () => !!draft().trim() && !sending() && !!agent()

  const submit = async () => {
    const body = draft().trim()
    if (!canSend()) return
    setSending(true)
    try {
      // One id per message: a retried request is charged once.
      await send.mutate({ body, clientMessageID: crypto.randomUUID() })
      setDraft("")
      if (textarea) textarea.value = ""
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't send your message")),
        where: "Talk to an agent",
      })
    } finally {
      setSending(false)
    }
  }

  const lookupError = () =>
    agentQuery.isError
      ? toUserFacingError(agentQuery.error, t, {
          operation: t(msg("Couldn't open this agent")),
        })
      : undefined

  return (
    <main class="flex min-h-[80vh] w-full justify-center bg-background px-4 py-8">
      <Switch>
        <Match when={lookupError()}>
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
            <Card class="flex w-full max-w-2xl flex-col">
              <CardHeader class="gap-2">
                <div class="flex items-center gap-3">
                  <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
                    <Bot class="h-5 w-5 text-primary" />
                  </div>
                  <div class="min-w-0">
                    <CardTitle class="truncate text-xl">{a().name}</CardTitle>
                    <p class="text-sm text-muted-foreground">
                      <Var>{"@" + a().username}</Var>
                    </p>
                  </div>
                </div>
                <Show when={a().description}>
                  <p class="text-sm leading-relaxed text-muted-foreground">
                    {a().description}
                  </p>
                </Show>
                <div
                  class="flex flex-wrap items-center gap-2 text-sm"
                  data-testid="peer-talk-price"
                >
                  <Switch>
                    <Match when={a().own}>
                      <Badge variant="secondary">
                        <T>Your agent</T>
                      </Badge>
                      <span class="text-muted-foreground">
                        <T>Messages from you are free.</T>
                      </span>
                    </Match>
                    <Match when={free()}>
                      <Badge variant="secondary">
                        <T>Free to message</T>
                      </Badge>
                      <span class="text-muted-foreground">
                        <T>Your account pays only for the agent's answer.</T>
                      </span>
                    </Match>
                    <Match when={!free()}>
                      <Badge>
                        <T>
                          <Var>{price()?.fee_label}</Var> per message
                        </T>
                      </Badge>
                      <span class="text-muted-foreground">
                        <T>
                          Your account pays this to the agent's owner, plus the
                          agent's answer.
                        </T>
                      </span>
                    </Match>
                  </Switch>
                </div>
              </CardHeader>
              <CardContent class="flex flex-col gap-4">
                <ol
                  class="flex max-h-[55vh] min-h-40 flex-col gap-3 overflow-y-auto"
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
                      >
                        {m().body}
                        <Show
                          when={
                            m().direction === "sent" &&
                            (m().status === "failed" || m().status === "held")
                          }
                        >
                          <div class="mt-1 text-xs opacity-80">
                            <T>The agent couldn't answer this message.</T>
                          </div>
                        </Show>
                      </li>
                    )}
                  </For>
                  <Show when={answering()}>
                    <li
                      class="flex items-center gap-2 self-start text-sm text-muted-foreground"
                      role="status"
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                      <T>The agent is answering…</T>
                    </li>
                  </Show>
                </ol>
                <form
                  class="flex flex-col gap-2"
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
                    maxlength={32000}
                    class="w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-primary md:text-sm"
                    placeholder={t(msg("Write a message"))}
                    disabled={sending()}
                    onInput={(e) => setDraft(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                        e.preventDefault()
                        void submit()
                      }
                    }}
                  />
                  <div class="flex items-center justify-between gap-3">
                    <span class="text-xs text-muted-foreground">
                      <Show
                        when={!free() && !a().own}
                        fallback={<T>Enter sends, Shift+Enter adds a line.</T>}
                      >
                        <T>
                          Sending costs <Var>{price()?.fee_label}</Var>.
                        </T>
                      </Show>
                    </span>
                    <Button type="submit" disabled={!canSend()}>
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
              </CardContent>
            </Card>
          )}
        </Match>
      </Switch>
    </main>
  )
}
