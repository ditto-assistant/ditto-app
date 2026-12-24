import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For, Show } from "solid-js"

import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { ChevronRight } from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"
import {
  type DiscordEventAttachment,
  type DiscordEventMessage,
  type DiscordEventOutcome,
  type DiscordEventSource,
  type DiscordWebhookEvent,
  parseDiscordWebhookEvent,
} from "@/lib/discordWebhookEvent"
import { formatChatTimestamp } from "@/lib/time"

import {
  discordEventDescription,
  discordEventTitle,
  discordOutcomeLabel,
} from "./discordWebhookCopy"
import "./DiscordWebhookEventView.css"

/**
 * A Discord gateway event as the messages people wrote, in place of the prompt
 * the backend built around them. The prompt, the owner's instructions and every
 * id stay one press away for audit. Message text is drawn as plain text: it was
 * written by strangers, so no markdown, embeds or links are made from it.
 */
export default function DiscordWebhookEventView(props: {
  source: DiscordEventSource | null
  /** Null when the prompt matches neither known format. */
  event: DiscordWebhookEvent | null
  prompt: string
  outcome: DiscordEventOutcome
  /** Draw the event's own heading; a dialog has one already. */
  showHeading?: boolean
  /** Reads the rest of a prompt the bounded feed cut, when it did. */
  tail?: (onText: (text: string) => void) => JSX.Element
  hasResponse: boolean
  /** Draws the agent's reply; called once, so a live reply is not remounted. */
  response: () => JSX.Element
}) {
  const t = useT()
  const [rest, setRest] = createSignal("")
  const prompt = () => props.prompt + rest()
  const event = createMemo(() =>
    rest() ? (parseDiscordWebhookEvent(prompt()) ?? props.event) : props.event
  )
  const outcomeLabel = () => discordOutcomeLabel(t, props.source, props.outcome)
  return (
    <div class="discord-event" data-testid="discord-event-view">
      <Show when={props.showHeading}>
        <header class="discord-event-heading">
          <ConnectorLogo provider="discord" size={18} decorative />
          <div class="min-w-0">
            <p class="discord-event-title">
              {discordEventTitle(t, props.source)}
            </p>
            <p class="discord-event-meta">
              {discordEventDescription(t, event())}
            </p>
          </div>
        </header>
      </Show>
      <Show
        when={event()}
        fallback={<p class="discord-event-plain">{prompt()}</p>}
      >
        {(current) => <DiscordEventBody event={current()} />}
      </Show>
      <Show when={props.tail}>{(tail) => tail()(setRest)}</Show>
      <Show when={event()}>
        {(current) => (
          <DiscordEventDetails event={current()} prompt={prompt()} />
        )}
      </Show>
      <Show when={props.hasResponse}>
        <section
          class="discord-event-response"
          aria-label={t(msg("Agent response"))}
        >
          <div class="discord-event-response-head">
            <h3>
              <T>Agent response</T>
            </h3>
            <Show when={outcomeLabel()}>
              <span
                class="discord-event-status"
                data-outcome={props.outcome}
                data-testid="discord-event-outcome"
              >
                {outcomeLabel()}
              </span>
            </Show>
          </div>
          {props.response()}
        </section>
      </Show>
    </div>
  )
}

function DiscordEventBody(props: { event: DiscordWebhookEvent }) {
  const t = useT()
  return (
    <>
      <Show when={props.event.topic}>
        <p class="discord-event-notice">
          {t(msg("Watching for: {{topic}}"), {
            topic: props.event.topic ?? "",
          })}
        </p>
      </Show>
      <Show when={props.event.gaps.length > 0}>
        <p class="discord-event-notice" data-testid="discord-event-gaps">
          {t(
            msg(
              "Some older messages were not checked in busy channels: {{channels}}"
            ),
            { channels: props.event.gaps.join(", ") }
          )}
        </p>
      </Show>
      <Show when={props.event.shownCount < props.event.totalCount}>
        <p class="discord-event-notice">
          {t(msg("Showing the newest {{shown}} of {{total}} messages."), {
            shown: props.event.shownCount,
            total: props.event.totalCount,
          })}
        </p>
      </Show>
      <Show
        when={props.event.messages.length > 0}
        fallback={
          <Show when={props.event.unparsedMessages}>
            {(text) => <p class="discord-event-plain">{text()}</p>}
          </Show>
        }
      >
        <ul
          class="discord-event-messages"
          aria-label={t(msg("Discord messages"))}
        >
          <For each={props.event.messages} keyed={false}>
            {(message) => <DiscordMessage message={message()} />}
          </For>
        </ul>
      </Show>
    </>
  )
}

/** A steady hue per person, so a batch from several people scans by color. */
const authorHue = (message: DiscordEventMessage) => {
  let hash = 0
  for (const char of message.authorId || message.author)
    hash = (hash * 31 + char.codePointAt(0)!) % 100_003
  // The golden angle, so ids that differ by one land far apart.
  return Math.round(hash * 137.508) % 360
}

const authorInitial = (author: string) =>
  (Array.from(author.replace(/^[^\p{L}\p{N}]+/u, ""))[0] ?? "?").toUpperCase()

function DiscordMessage(props: { message: DiscordEventMessage }) {
  const time = () => {
    const value = props.message.timestamp
    const date = value ? new Date(value) : undefined
    return date && Number.isFinite(date.getTime()) ? date : undefined
  }
  return (
    <li
      class="discord-event-message"
      data-testid="discord-event-message"
      data-mentioned={props.message.mentionedSubnet ? "true" : undefined}
    >
      <span
        class="discord-event-avatar"
        style={{ "--discord-author-hue": String(authorHue(props.message)) }}
        aria-hidden="true"
      >
        {authorInitial(props.message.author)}
      </span>
      <div class="discord-event-message-main">
        <Show when={props.message.replyTo}>
          {(reply) => <DiscordReplyQuote reply={reply()} />}
        </Show>
        <div class="discord-event-byline">
          <span class="discord-event-author">{props.message.author}</span>
          <Show when={props.message.handle}>
            <span class="discord-event-handle">@{props.message.handle}</span>
          </Show>
          <Show when={props.message.channelLabel}>
            <span class="discord-event-pill">{props.message.channelLabel}</span>
          </Show>
          <Show when={time()}>
            {(date) => (
              <time
                class="discord-event-time"
                datetime={date().toISOString()}
                title={date().toLocaleString()}
              >
                {formatChatTimestamp(date())}
              </time>
            )}
          </Show>
          <Show when={props.message.mentionedSubnet}>
            <span class="discord-event-mention">
              <T>Mentioned</T>
            </span>
          </Show>
        </div>
        <Show
          when={props.message.content}
          fallback={
            <Show when={props.message.attachments.length === 0}>
              <p class="discord-event-empty">
                <T>No text</T>
              </p>
            </Show>
          }
        >
          <p class="discord-event-content">{props.message.content}</p>
        </Show>
        <Show when={props.message.attachments.length > 0}>
          <ul class="discord-event-attachments">
            <For each={props.message.attachments} keyed={false}>
              {(file) => (
                <li>
                  <DiscordAttachment file={file()} />
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </li>
  )
}

function DiscordReplyQuote(props: {
  reply: NonNullable<DiscordEventMessage["replyTo"]>
}) {
  const t = useT()
  return (
    <blockquote class="discord-event-quote">
      <Show
        when={props.reply.author || props.reply.snippet}
        fallback={<T>Replying to an earlier message</T>}
      >
        <Show when={props.reply.author}>
          {(author) => (
            <span class="discord-event-quote-author">
              {t(msg("Replying to {{author}}"), { author: author() })}
            </span>
          )}
        </Show>
        <Show when={props.reply.snippet}>
          <span class="discord-event-quote-text">{props.reply.snippet}</span>
        </Show>
      </Show>
    </blockquote>
  )
}

function DiscordAttachment(props: { file: DiscordEventAttachment }) {
  return (
    <Show
      when={props.file.url}
      fallback={<span class="discord-event-attachment">{props.file.name}</span>}
    >
      {(url) => (
        <a
          class="discord-event-attachment"
          href={url()}
          target="_blank"
          rel="noopener noreferrer nofollow"
        >
          <span class="discord-event-attachment-name">{props.file.name}</span>
          {/* The sender chose the name, so say where the link really goes. */}
          <span class="discord-event-attachment-host">
            {new URL(url()).host}
          </span>
        </a>
      )}
    </Show>
  )
}

function DiscordEventDetails(props: {
  event: DiscordWebhookEvent
  prompt: string
}) {
  const t = useT()
  const fields = () =>
    [
      ["connection_id", props.event.connectionId],
      ["channel_id", props.event.channelId],
      ["thread_id", props.event.threadId],
    ].filter((field): field is [string, string] => !!field[1])
  const messageIds = () =>
    props.event.messages.filter(
      (message) => message.authorId || message.messageId
    )
  return (
    <details class="discord-event-details" data-testid="discord-event-details">
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <T>Technical details & standing instructions</T>
      </summary>
      <div class="discord-event-details-body">
        <Show when={props.event.standingInstructions}>
          <section>
            <h4>
              <T>Owner standing instructions</T>
            </h4>
            <p class="discord-event-instructions">
              {props.event.standingInstructions}
            </p>
          </section>
        </Show>
        <Show when={fields().length > 0 || messageIds().length > 0}>
          <dl>
            <For each={fields()} keyed={false}>
              {(field) => (
                <div>
                  <dt>{field()[0]}</dt>
                  <dd>{field()[1]}</dd>
                </div>
              )}
            </For>
            <For each={messageIds()} keyed={false}>
              {(message) => (
                <div>
                  <dt>{message().author}</dt>
                  <dd>
                    {[
                      message().authorId && `author_id=${message().authorId}`,
                      message().messageId &&
                        `message_id=${message().messageId}`,
                      message().threadId && `thread_id=${message().threadId}`,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </Show>
        <section>
          <h4>
            <T>Prompt sent to the agent</T>
          </h4>
          <pre
            tabindex="0"
            aria-label={t(msg("Prompt sent to the agent"))}
            data-testid="discord-event-raw-prompt"
          >
            {props.prompt}
          </pre>
        </section>
      </div>
    </details>
  )
}
