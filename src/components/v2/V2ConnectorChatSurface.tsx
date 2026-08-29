/**
 * Native 1:1 connector chat view.
 *
 * Renders a connector-backed external thread (Telegram / Slack / Discord) as
 * one continuous chronological stream of per-message rows — not the legacy
 * per-batch cards — with a platform-styled composer at the bottom. The bubble
 * rendering reuses the ConnectorTranscript primitives (the stream container
 * carries `connector-transcript` + data-platform, so the pill/tail, bordered
 * cards, and AAA accent palette all apply unchanged); V2ConnectorChat.css adds
 * the surface chrome, day separators, timestamps, Discord variant, composer.
 *
 * Scroll is deliberately self-contained (this is NOT ChatFeed): pinned to
 * bottom while the reader is at the bottom, position preserved when older
 * pages prepend, nothing else.
 */

import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import type { Session } from "@/api/sessions"
import { FLAG_CHAT_CONNECTORS, FLAG_CHAT_CONNECTORS_SEND } from "@/api/features"
import {
  ArrowUp,
  AudioLines,
  FileText,
  Image as ImageIcon,
  Loader2,
  Play,
} from "@/components/v2/V2AppIcons"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useFeature } from "@/hooks/useFeatures"
import {
  useConnectorAutoSync,
  useConnectorConnections,
  useConnectorMessages,
} from "@/hooks/useConnectorMessages"
import {
  buildConnectorChatItems,
  connectionForProvider,
  connectorAttachmentIsInlineImage,
  connectorAttachmentLabel,
  connectorComposerPlaceholder,
  connectorComposerState,
  connectorMessageHasText,
  connectorPlatformForProvider,
  connectorSendStatus,
  connectorTimeLabel,
} from "@/lib/connectorChat"
import { speakerAccent, speakerInitials } from "@/lib/connectorTranscript"
import { msg, useT } from "@/i18n"
import "@/components/chat-message/ConnectorTranscript.css"
import "./V2ConnectorChat.css"

const PLATFORM_LABEL: Record<string, string> = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  unknown: "Chat",
}

/** Reader counts as "at the bottom" (stay pinned) within this many px. */
const PIN_THRESHOLD_PX = 48

export const V2ConnectorChatSkeleton: Component = () => (
  <div class="v2-connector-chat-skeleton" aria-hidden="true">
    <div class="is-bar" />
    <div class="is-bar is-own" />
    <div class="is-bar" />
    <div class="is-bar" />
    <div class="is-bar is-own" />
  </div>
)

interface V2ConnectorChatSurfaceProps {
  session: Session
}

/** Compact per-type mark for a non-inline attachment chip. */
const AttachmentIcon: Component<{ type: string }> = (props) => {
  const Icon = () => {
    switch (props.type) {
      case "image":
        return ImageIcon
      case "video":
        return Play
      case "audio":
        return AudioLines
      default:
        return FileText
    }
  }
  return <Dynamic component={Icon()} size={14} aria-hidden="true" />
}

const V2ConnectorChatSurface: Component<V2ConnectorChatSurfaceProps> = (
  props
) => {
  const t = useT()
  const platform = () =>
    connectorPlatformForProvider(props.session.metadata?.provider)
  const chatLabel = () => props.session.metadata?.chat || props.session.title
  const providerLabel = () =>
    props.session.metadata?.connector || PLATFORM_LABEL[platform()]

  const connectorsEnabled = useFeature(FLAG_CHAT_CONNECTORS)
  const sendFlagEnabled = useFeature(FLAG_CHAT_CONNECTORS_SEND)
  const thread = useConnectorMessages(() => props.session.id)
  const connections = useConnectorConnections()
  useConnectorAutoSync(() => props.session)

  const connection = createMemo(() =>
    connections.isPending
      ? null
      : connectionForProvider(
          connections.data ?? [],
          props.session.metadata?.provider
        )
  )
  const composer = createMemo(() =>
    connectorComposerState({
      connectorsEnabled: connectorsEnabled(),
      sendEnabled: sendFlagEnabled(),
      connection: connection(),
    })
  )
  const syncStatusLabel = () => {
    switch (
      connectorSendStatus({
        composerEnabled: composer().enabled,
        sendMode: connection()?.capabilities?.sendMode,
      })
    ) {
      case "read-send-webhook":
        // Honest about the mechanism: the message posts as the user via a
        // bot webhook (Discord), not from their own account session.
        return t(
          msg("Synced via Ditto · read + send · posts as you via a bot webhook")
        )
      case "read-send":
        return t(msg("Synced via Ditto · read + send"))
      default:
        return t(msg("Synced via Ditto · read-only"))
    }
  }

  const items = createMemo(() => buildConnectorChatItems(thread.messages()))

  // ------------------------------------------------------------- scrolling
  let scrollRef: HTMLDivElement | undefined
  const setScrollRef = (element: HTMLDivElement): void => {
    scrollRef = element
  }
  const [pinned, setPinned] = createSignal(true)

  const isAtBottom = (el: HTMLElement): boolean =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= PIN_THRESHOLD_PX

  const scrollToBottom = (): void => {
    if (!scrollRef) return
    scrollRef.scrollTop = scrollRef.scrollHeight
  }

  onMount(() => {
    scrollToBottom()
    // The container reaches its final size a few frames after mount (surface
    // transition, fonts, the mobile drawer settling), and content height grows
    // as bubbles lay out. While the reader is pinned, follow every size change
    // to the bottom — this is what makes the cold open land on the newest
    // message on every viewport.
    if (typeof ResizeObserver === "undefined" || !scrollRef) return
    const observer = new ResizeObserver(() => {
      if (pinned()) scrollToBottom()
    })
    observer.observe(scrollRef)
    const stream = scrollRef.querySelector(".v2-connector-chat-stream")
    if (stream) observer.observe(stream)
    onCleanup(() => observer.disconnect())
  })

  // Auto-scroll on new messages only while the reader is pinned to the bottom;
  // a reader who scrolled up keeps their place. NOT deferred: the initial run
  // covers the cold-open case where items are already populated at mount but
  // the container gets its final height a frame later (onMount alone raced
  // that layout and left the reader at the top).
  createEffect(
    on(
      () => items().length,
      () => {
        if (pinned()) requestAnimationFrame(scrollToBottom)
      }
    )
  )

  const loadOlder = (): void => {
    const el = scrollRef
    if (!el || thread.isFetchingOlder()) return
    // Preserve the reader's anchor while the older page prepends: keep the
    // distance from the BOTTOM constant across the height change.
    const fromBottom = el.scrollHeight - el.scrollTop
    void thread.fetchOlder().then(() => {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight - fromBottom
      })
    })
  }

  // -------------------------------------------------------------- composer
  const [draft, setDraft] = createSignal("")
  let fieldRef: HTMLTextAreaElement | undefined
  const setFieldRef = (element: HTMLTextAreaElement): void => {
    fieldRef = element
  }

  const submit = (): void => {
    if (!composer().enabled || thread.isSending()) return
    const text = draft().trim()
    if (!text) return
    thread.send(text)
    setDraft("")
    if (fieldRef) fieldRef.style.height = ""
    setPinned(true)
    requestAnimationFrame(scrollToBottom)
  }

  const autoGrow = (el: HTMLTextAreaElement): void => {
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }

  return (
    <section
      class="v2-connector-chat"
      aria-label={t(msg("Connected chat conversation"))}
      data-testid="v2-connector-chat"
    >
      <header class="v2-connector-chat-header">
        <ConnectorLogo
          logoKey={props.session.metadata?.logoKey}
          provider={props.session.metadata?.provider}
          size={22}
          avatar
          avatarSize={36}
          aria-label={providerLabel()}
        />
        <div class="v2-connector-chat-heading">
          <h2 class="v2-connector-chat-title">{chatLabel()}</h2>
          <p class="v2-connector-chat-subtitle">
            <span class="v2-connector-chat-provider">{providerLabel()}</span>
            <span aria-hidden="true">·</span>
            <span>{syncStatusLabel()}</span>
          </p>
        </div>
      </header>

      <div
        ref={setScrollRef}
        class="v2-connector-chat-scroll"
        onScroll={(event) => setPinned(isAtBottom(event.currentTarget))}
        tabindex="0"
        aria-label={t(msg("Message history"))}
      >
        <Show when={thread.hasMore()}>
          <div class="v2-connector-load-older">
            <button
              type="button"
              onClick={loadOlder}
              disabled={thread.isFetchingOlder()}
              aria-label={t(msg("Load older messages"))}
            >
              <Show
                when={thread.isFetchingOlder()}
                fallback={<span>{t(msg("Load older messages"))}</span>}
              >
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                <span>{t(msg("Loading…"))}</span>
              </Show>
            </button>
          </div>
        </Show>

        <ol
          class="connector-transcript v2-connector-chat-stream"
          data-platform={platform()}
          role="log"
          aria-label={`${providerLabel()} conversation in ${chatLabel()}`}
        >
          <For each={items()}>
            {(item) => {
              const senderName = () =>
                item.message.senderName || item.message.senderId
              return (
                <li>
                  <Show when={item.daySeparator}>
                    <div class="v2-connector-day" role="separator">
                      {item.daySeparator}
                    </div>
                  </Show>
                  <div
                    class="connector-message"
                    classList={{
                      "is-own": item.message.isFromSelf,
                      "is-continuation": item.continuation,
                      "is-unattributed":
                        !senderName() && !item.message.isFromSelf,
                    }}
                  >
                    <Show
                      when={
                        senderName() &&
                        !item.continuation &&
                        !item.message.isFromSelf
                      }
                    >
                      <div
                        class="connector-avatar"
                        data-accent={speakerAccent(senderName())}
                        aria-hidden="true"
                      >
                        {speakerInitials(senderName())}
                      </div>
                    </Show>
                    <div class="connector-bubble-column">
                      <Show
                        when={
                          senderName() &&
                          !item.continuation &&
                          !item.message.isFromSelf
                        }
                      >
                        <span
                          class="connector-speaker"
                          data-accent={speakerAccent(senderName())}
                        >
                          {senderName()}
                        </span>
                      </Show>
                      {/* Attachment-only messages (text "") skip the bubble
                          entirely — their attachments stand alone. */}
                      <Show when={connectorMessageHasText(item.message)}>
                        <div class="connector-bubble">
                          <span class="sr-only">
                            {item.message.isFromSelf
                              ? t(msg("You"))
                              : senderName()}
                            {": "}
                          </span>
                          <MarkdownRenderer>
                            {item.message.text}
                          </MarkdownRenderer>
                          <span
                            class="v2-connector-hover-time"
                            aria-hidden="true"
                          >
                            {connectorTimeLabel(item.sentAt)}
                          </span>
                        </div>
                      </Show>
                      <For each={item.message.attachments}>
                        {(attachment) => (
                          <Show
                            when={connectorAttachmentIsInlineImage(attachment)}
                            fallback={
                              <span class="v2-connector-attachment-chip">
                                <AttachmentIcon type={attachment.type} />
                                <span>
                                  {connectorAttachmentLabel(attachment)}
                                </span>
                              </span>
                            }
                          >
                            <img
                              class="v2-connector-attachment-image"
                              src={attachment.url}
                              alt={
                                attachment.name || t(msg("Image attachment"))
                              }
                              loading="lazy"
                            />
                          </Show>
                        )}
                      </For>
                      <Show when={item.endOfRun}>
                        <time
                          class="v2-connector-time"
                          classList={{ "is-own": item.message.isFromSelf }}
                          datetime={item.message.sentAt}
                        >
                          {connectorTimeLabel(item.sentAt)}
                        </time>
                      </Show>
                    </div>
                  </div>
                </li>
              )
            }}
          </For>
        </ol>
      </div>

      <div class="v2-connector-composer" data-platform={platform()}>
        <Show
          when={composer().enabled}
          fallback={
            <div class="v2-connector-composer-disabled" role="status">
              {composer().hint}
            </div>
          }
        >
          <textarea
            ref={setFieldRef}
            class="v2-connector-composer-field"
            rows="1"
            placeholder={connectorComposerPlaceholder(chatLabel())}
            aria-label={connectorComposerPlaceholder(chatLabel())}
            value={draft()}
            onInput={(event) => {
              setDraft(event.currentTarget.value)
              autoGrow(event.currentTarget)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                submit()
              }
            }}
          />
          <button
            type="button"
            class="v2-connector-composer-send"
            onClick={submit}
            disabled={thread.isSending() || draft().trim().length === 0}
            aria-label={t(msg("Send message"))}
          >
            <Show
              when={thread.isSending()}
              fallback={<ArrowUp size={18} aria-hidden="true" />}
            >
              <Loader2 size={18} class="animate-spin" aria-hidden="true" />
            </Show>
          </button>
        </Show>
      </div>
    </section>
  )
}

export default V2ConnectorChatSurface
