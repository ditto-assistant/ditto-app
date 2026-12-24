import DittoGlyph from "@/components/brand/DittoGlyph"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { fetchEventSource } from "@/lib/fetch-event-source"

type Turn = { question: string; answer: string }

// Keep generated content as text. Only linked sources from this share
// origin can open a new tab. Never render model HTML or remote images.
function Answer(props: { text: string }) {
  const fragments = props.text.split(
    /(\[[^\]\n]+\]\([^\s)]+\)|\*\*[^*\n]+\*\*)/g
  )
  return (
    <div class="trial-answer whitespace-pre-wrap">
      <For each={fragments.map((part, i) => ({ part, i }))}>
        {({ part, i }) => {
          if (i % 2 === 0) return part
          if (part.startsWith("**")) return <strong>{part.slice(2, -2)}</strong>
          const split = part.indexOf("](")
          const label = part.slice(1, split)
          const href = part.slice(split + 2, -1)
          let url: URL
          try {
            url = new URL(href, location.href)
          } catch {
            return label
          }
          if (
            url.origin !== location.origin ||
            !/^\/(s\/|public\/memory|@)/.test(url.pathname)
          )
            return label
          return (
            <a href={url.href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          )
        }}
      </For>
    </div>
  )
}

export function PrivateChat(props: {
  handle: string
  subject: string
  revision: string
  refresh: () => void
}) {
  const [turns, setTurns] = createSignal<Turn[]>([])
  const [draft, setDraft] = createSignal("")
  const [pending, setPending] = createSignal("")
  const [partial, setPartial] = createSignal("")
  const [error, setError] = createSignal("")
  const [active, setActive] = createSignal<AbortController>()
  const [box, setBox] = createSignal<HTMLTextAreaElement>()
  const [logElement, setLog] = createSignal<HTMLDivElement>()
  // Only explicit send, failure, and reset replace the browser-owned draft.
  function replaceDraft(text: string) {
    const input = box()
    if (input) input.value = text
    setDraft(text)
  }
  function clear() {
    active()?.abort()
    setActive(undefined)
    setTurns([])
    setPending("")
    setPartial("")
    setError("")
    replaceDraft("")
    box()?.focus()
  }
  onCleanup(() => active()?.abort())
  function scroll() {
    requestAnimationFrame(() => {
      const log = logElement()
      if (log?.isConnected) log.scrollTo({ top: log.scrollHeight })
    })
  }
  async function send() {
    const question = box()?.value.trim()
    if (!question || active()) return
    const controller = new AbortController()
    setActive(controller)
    let answer = ""
    let done = false
    const history = turns()
      .slice(-8)
      .map((t) => "You: " + t.question + "\nDitto: " + t.answer)
      .join("\n")
      .slice(-7000)
    setError("")
    setPending(question)
    replaceDraft("")
    scroll()
    try {
      await fetchEventSource(
        "/api/profile/chat?" + new URLSearchParams({ handle: props.handle }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          openWhenHidden: true,
          redirect: "error",
          cache: "no-store",
          body: JSON.stringify({
            Revision: props.revision,
            Question: question,
            History: history,
            Subject: props.subject,
          }),
          async onopen(response) {
            if ([401, 403, 409].includes(response.status)) props.refresh()
            if (
              response.status !== 200 ||
              !response.headers
                .get("content-type")
                ?.startsWith("text/event-stream")
            ) {
              setError(
                response.status === 402
                  ? "You need more Ditto credits to send a message."
                  : response.status === 208
                    ? "Ditto is already answering. Try again shortly."
                    : "Couldn’t start a reply. Check your access and try again."
              )
              throw new Error("unavailable")
            }
          },
          onmessage(event) {
            if (controller.signal.aborted) return
            if (event.event === "error") throw new Error("interrupted")
            if (event.event === "done") done = true
            if (event.event === "chat.content") {
              const log = logElement()
              const nearEnd =
                !log || log.scrollHeight - log.scrollTop - log.clientHeight < 80
              answer += JSON.parse(event.data).data
              setPartial(answer)
              if (nearEnd) scroll()
            }
          },
          onerror(err) {
            throw err
          },
        }
      )
      if (controller.signal.aborted) return
      if (!done || !answer.trim()) throw new Error("missing answer")
      setTurns((old) => [...old, { question, answer }])
      scroll()
    } catch {
      if (!controller.signal.aborted) {
        replaceDraft(question)
        if (!error())
          setError("Ditto couldn’t finish the reply. Please try again.")
      }
    } finally {
      if (active() === controller) {
        setActive(undefined)
        setPending("")
        setPartial("")
      }
    }
  }
  return (
    <section class="private-chat" aria-label="Private chat">
      <div class="flex items-center justify-between gap-2">
        <strong>Ask Ditto privately</strong>
        <Show when={turns().length || pending() || error()}>
          <Button variant="ghost" onClick={clear}>
            Clear chat
          </Button>
        </Show>
      </div>
      <div
        ref={(element) => {
          setLog(element)
        }}
        class="trial-log"
        role="log"
        aria-label="Conversation"
      >
        <Show when={!turns().length && !pending()}>
          <div class="ask-intro">
            <DittoGlyph size={44} label="" />
            <h2>
              {props.subject ? "Ask about this topic" : "Ask about these notes"}
            </h2>
            <p>Get a private answer with links to the sources.</p>
            <For
              each={[
                "What are the main takeaways?",
                "Which topics come up most often?",
              ]}
            >
              {(prompt) => (
                <Button
                  variant="outline"
                  onClick={() => {
                    replaceDraft(prompt)
                    box()?.focus()
                  }}
                >
                  {prompt}
                </Button>
              )}
            </For>
          </div>
        </Show>
        <For each={turns()}>
          {(turn) => (
            <div>
              <div class="trial-question">{turn.question}</div>
              <Answer text={turn.answer} />
            </div>
          )}
        </For>
        <Show when={pending()}>
          <div class="trial-question">{pending()}</div>
          <div class="whitespace-pre-wrap">
            {partial() || "Reading the published notes…"}
          </div>
        </Show>
      </div>
      <Show when={error()}>
        <div role="alert" class="my-2 text-sm">
          {error()}
        </div>
      </Show>
      <form
        class="trial-compose"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <Textarea
          ref={(element) => {
            setBox(element)
          }}
          rows={1}
          maxlength={2000}
          aria-label="Message Ditto"
          placeholder={
            props.subject
              ? "Ask about this topic…"
              : turns().length
                ? "Ask a follow-up…"
                : "Ask about this Space…"
          }
          disabled={!!pending()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <Button
          type="submit"
          disabled={!draft().trim() || !!pending()}
          class="try rounded-full"
        >
          Send
        </Button>
      </form>
      <div class="mt-2 text-xs text-muted-foreground">
        Private to you. Uses your Ditto credits. Leaving or changing topics
        clears this chat.
      </div>
    </section>
  )
}
