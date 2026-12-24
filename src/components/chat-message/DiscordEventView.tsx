import { useQuery } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { For, Show } from "solid-js"

import { fetchMemoryByPairID } from "@/api/getSingleMemory"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { ChevronRight } from "@/components/shell/AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { type DiscordEventOutcome, safeDiscordURL } from "@/lib/discordEvent"
import { queryData } from "@/lib/queryData"
import { formatChatTimestamp } from "@/lib/time"
import type { DiscordEvent, DiscordEventMessage } from "@/types/messageContext"

import {
  discordEventDescription,
  discordEventTitle,
  discordOutcomeLabel,
} from "./discordEventCopy"
import "./DiscordEventView.css"

/** Where to read a whole event from: its saved pair, in its graph. */
export interface DiscordEventPair {
  pairId: string
  graph: string
}

/**
 * A Discord gateway event as the messages people wrote, in place of the prompt
 * the backend built around them. The prompt, the owner's instructions and every
 * id stay one press away for audit. Message text is drawn as plain text: it was
 * written by strangers, so no markdown, embeds or links are made from it.
 */
export default function DiscordEventView(props: {
  event: DiscordEvent
  /** Where the rest of a `partial` event is. */
  pair?: DiscordEventPair
  outcome: DiscordEventOutcome
  /** Draw the event's own heading; a dialog has one already. */
  showHeading?: boolean
  /** Draws the prompt the agent was sent. */
  prompt: () => JSX.Element
  hasResponse: boolean
  /** Draws the agent's reply; called once, so a live reply is not remounted. */
  response: () => JSX.Element
}) {
  const t = useT()
  const outcomeLabel = () => discordOutcomeLabel(t, props.event, props.outcome)
  return (
    <div class="discord-event" data-testid="discord-event-view">
      <Show when={props.showHeading}>
        <header class="discord-event-heading">
          <ConnectorLogo provider="discord" size={18} decorative />
          <div class="min-w-0">
            <p class="discord-event-title">
              {discordEventTitle(t, props.event)}
            </p>
            <p class="discord-event-meta">
              {discordEventDescription(t, props.event)}
            </p>
          </div>
        </header>
      </Show>
      <Show
        when={props.event.partial && props.pair}
        fallback={
          <DiscordEventContent event={props.event} prompt={props.prompt} />
        }
      >
        {(pair) => (
          <WholeDiscordEvent
            event={props.event}
            pair={pair()}
            prompt={props.prompt}
          />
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

/** An event the feed shortened: shows that copy until the whole one arrives. */
function WholeDiscordEvent(props: {
  event: DiscordEvent
  pair: DiscordEventPair
  prompt: () => JSX.Element
}) {
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: [
      "discord-event",
      user()?.uid ?? "",
      props.pair.graph,
      props.pair.pairId,
    ],
    queryFn: async () => {
      const pair = await fetchMemoryByPairID(
        props.pair.pairId,
        props.pair.graph
      )
      const event = pair.messageContext?.discordEvent
      // The feed had one, so a pair without it was not read in full.
      if (!event) throw new Error("The pair has no Discord event")
      return event
    },
    enabled: !!user()?.uid,
    // A delivered event never changes.
    staleTime: Infinity,
  }))
  return (
    <>
      <DiscordEventContent
        event={queryData(query) ?? props.event}
        prompt={props.prompt}
      />
      <Show when={query.isError}>
        <p class="discord-event-notice" role="status">
          <T>Some of this event could not be loaded.</T>{" "}
          <button
            type="button"
            class="min-h-11 underline underline-offset-4"
            onClick={() => void query.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>
    </>
  )
}

function DiscordEventContent(props: {
  event: DiscordEvent
  prompt: () => JSX.Element
}) {
  return (
    <>
      <DiscordEventBody event={props.event} />
      <DiscordEventDetails event={props.event} prompt={props.prompt} />
    </>
  )
}

function DiscordEventBody(props: { event: DiscordEvent }) {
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
      <Show when={(props.event.gaps?.length ?? 0) > 0}>
        <p class="discord-event-notice" data-testid="discord-event-gaps">
          {t(
            msg(
              "Some older messages were not checked in busy channels: {{channels}}"
            ),
            { channels: (props.event.gaps ?? []).join(", ") }
          )}
        </p>
      </Show>
      <Show when={props.event.messages.length < props.event.totalCount}>
        <p class="discord-event-notice">
          {t(msg("Showing {{shown}} of {{total}} messages."), {
            shown: props.event.messages.length,
            total: props.event.totalCount,
          })}
        </p>
      </Show>
      <Show when={props.event.messages.length > 0}>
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
  for (const char of message.author.id || message.author.name)
    hash = (hash * 31 + char.codePointAt(0)!) % 100_003
  // The golden angle, so ids that differ by one land far apart.
  return Math.round(hash * 137.508) % 360
}

const authorInitial = (author: string) =>
  (Array.from(author.replace(/^[^\p{L}\p{N}]+/u, ""))[0] ?? "?").toUpperCase()

function DiscordMessage(props: { message: DiscordEventMessage }) {
  // Shown only when it adds something to the display name.
  const handle = () => {
    const { name, username } = props.message.author
    return username?.toLowerCase() === name.toLowerCase() ? "" : username
  }
  const attachments = () => props.message.attachments ?? []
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
        {authorInitial(props.message.author.name)}
      </span>
      <div class="discord-event-message-main">
        <Show when={props.message.replyTo}>
          {(reply) => <DiscordReplyQuote reply={reply()} />}
        </Show>
        <div class="discord-event-byline">
          <span class="discord-event-author">{props.message.author.name}</span>
          <Show when={handle()}>
            <span class="discord-event-handle">@{handle()}</span>
          </Show>
          <Show when={props.message.channelName}>
            <span class="discord-event-pill">
              {props.message.channelName}
              <Show when={props.message.netuid}>
                {" "}
                (SN{props.message.netuid})
              </Show>
            </span>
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
            <Show when={attachments().length === 0}>
              <p class="discord-event-empty">
                <T>No text</T>
              </p>
            </Show>
          }
        >
          <p class="discord-event-content">{props.message.content}</p>
        </Show>
        <Show when={attachments().length > 0}>
          <ul class="discord-event-attachments">
            <For each={attachments()} keyed={false}>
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
              {t(msg("Replying to {{author}}"), { author: author().name })}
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

function DiscordAttachment(props: {
  file: NonNullable<DiscordEventMessage["attachments"]>[number]
}) {
  return (
    <Show
      when={safeDiscordURL(props.file.url)}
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
  event: DiscordEvent
  prompt: () => JSX.Element
}) {
  const t = useT()
  const fields = () =>
    [
      ["connection_id", props.event.connectionID],
      ["channel_id", props.event.channelID],
      ["thread_id", props.event.threadID],
    ].filter((field): field is [string, string] => !!field[1])
  const messageIds = () =>
    props.event.messages.filter(
      (message) => message.author.id || message.messageID
    )
  return (
    <details class="discord-event-details" data-testid="discord-event-details">
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <T>Technical details & standing instructions</T>
      </summary>
      <div class="discord-event-details-body">
        <Show when={props.event.instructions}>
          <section>
            <h4>
              <T>Owner standing instructions</T>
            </h4>
            <p class="discord-event-instructions">{props.event.instructions}</p>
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
                  <dt>{message().author.name}</dt>
                  <dd>
                    {[
                      message().author.id && `author_id=${message().author.id}`,
                      message().messageID &&
                        `message_id=${message().messageID}`,
                      message().threadID && `thread_id=${message().threadID}`,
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
            {props.prompt()}
          </pre>
        </section>
      </div>
    </details>
  )
}
