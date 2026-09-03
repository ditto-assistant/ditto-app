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
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import {
  CONNECTOR_SEND_MAX_BYTES,
  CONNECTOR_SEND_MAX_FILES,
  type ConnectorAttachment,
  fetchConnectorAttachment,
} from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { withConnectorTitleQualifier } from "@/lib/connectorThreadTitles"
import { FLAG_CHAT_CONNECTORS, FLAG_CHAT_CONNECTORS_SEND } from "@/api/features"
import {
  ArrowUp,
  AudioLines,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Play,
  X,
} from "@/components/v2/V2AppIcons"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { TokenUsageDisplay } from "@/components/chat-message/TokenUsageDisplay"
import { V2Glyph } from "@/components/v2/V2Brand"
import { useFeature } from "@/hooks/useFeatures"
import { useConnectorDittoChat } from "@/hooks/useConnectorDittoChat"
import {
  useConnectorAutoSync,
  useConnectorConnections,
  useConnectorMessages,
} from "@/hooks/useConnectorMessages"
import {
  addConnectorFiles,
  buildConnectorThreadItems,
  connectionForProvider,
  connectorAttachmentLabel,
  connectorAttachmentTypeForFile,
  type ConnectorComposerMode,
  connectorComposerPlaceholder,
  connectorComposerState,
  connectorMessageAttachments,
  connectorMessageHasText,
  connectorPastedFileName,
  connectorPlatformForProvider,
  type ConnectorPlatformItem,
  type ConnectorPrivateItem,
  connectorTimeLabel,
  draftHasDittoPrefix,
  effectiveComposerMode,
  stripDittoPrefix,
} from "@/lib/connectorChat"
import { speakerAccent, speakerInitials } from "@/lib/connectorTranscript"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  discordBotInviteURL,
  isDiscordWebhookPermissionError,
} from "@/lib/discordOAuth"
import { msg, useT } from "@/i18n"
import { toast } from "sonner-solid"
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

/** How long a send keeps the view glued to the bottom while media lays out. */
const SEND_FOLLOW_MS = 2000

/**
 * The composer mode the user explicitly chose, per session id, for this app
 * session — reopening a thread keeps the mode it was left in. In-memory on
 * purpose: a fresh app open should fall back to the capability-driven default.
 */
const composerModeChoices = new Map<string, ConnectorComposerMode>()

/**
 * Loading wireframe for the native connector chat.
 *
 * It carries a placeholder composer footer — including the Thread | Ditto
 * toggle — because that control must never blink out of the surface: the
 * skeleton→loaded swap is the one path that could remove it, and a toggle
 * that appears late also shifts the composer's layout under the user's thumb.
 * Inert and aria-hidden; the real toggle takes over on the next frame.
 */
export const V2ConnectorChatSkeleton: Component = () => (
  <div class="v2-connector-chat-skeleton-surface" aria-hidden="true">
    <div class="v2-connector-chat-skeleton">
      <div class="is-bar" />
      <div class="is-bar is-own" />
      <div class="is-bar" />
      <div class="is-bar" />
      <div class="is-bar is-own" />
    </div>
    <div class="v2-connector-composer">
      <div class="v2-connector-composer-meta">
        <div class="v2-connector-mode-toggle">
          <span class="v2-connector-mode-option" aria-pressed="true">
            <span>Thread</span>
          </span>
          <span class="v2-connector-mode-option">
            <span>Ditto</span>
          </span>
        </div>
      </div>
      <div class="v2-connector-composer-row">
        <div class="v2-connector-composer-fieldwrap">
          <div class="v2-connector-composer-field" />
        </div>
      </div>
    </div>
  </div>
)

interface V2ConnectorChatSurfaceProps {
  session: Session
  /**
   * Short qualifier ("Group", "Channel", a short id suffix) appended to the
   * header title when this thread shares its name with another in the same
   * connector folder, so the open thread reads the same as its sidebar row.
   * Absent for the overwhelming majority of threads, which need no qualifier.
   */
  titleQualifier?: string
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

/**
 * Thumbnail for a file staged in the composer. Images get a real preview from
 * a local object URL (revoked on unmount); everything else gets its type mark,
 * so the user can tell four attached files apart before sending them.
 */
const ComposerFilePreview: Component<{ file: File }> = (props) => {
  const type = () => connectorAttachmentTypeForFile(props.file)
  const [preview, setPreview] = createSignal("")
  createEffect(() => {
    const file = props.file
    if (connectorAttachmentTypeForFile(file) !== "image") {
      setPreview("")
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    onCleanup(() => {
      setPreview("")
      URL.revokeObjectURL(url)
    })
  })
  return (
    <Show
      when={preview()}
      fallback={
        <span class="v2-connector-attach-glyph" aria-hidden="true">
          <AttachmentIcon type={type()} />
        </span>
      }
    >
      <img class="v2-connector-attach-thumb" src={preview()} alt="" />
    </Show>
  )
}

type AttachmentLoadState = "idle" | "loading" | "ready" | "error"

/**
 * Provider media with a direct public URL can render normally. Telegram media
 * uses a relative Ditto URL, so it is fetched with Firebase auth and converted
 * to a short-lived local blob URL. Images/video/audio load near the viewport;
 * files wait for a click so opening a long thread never downloads every file.
 */
const ConnectorAttachmentView: Component<{
  attachment: ConnectorAttachment
}> = (props) => {
  const t = useT()
  const [state, setState] = createSignal<AttachmentLoadState>("idle")
  const [localURL, setLocalURL] = createSignal("")
  const [error, setError] = createSignal("")
  let root: HTMLDivElement | undefined
  let objectURL = ""
  let controller: AbortController | undefined

  const isAuthenticated = () => props.attachment.url.startsWith("/api/")

  const load = async (): Promise<string> => {
    if (localURL()) return localURL()
    if (!props.attachment.url) {
      setState("error")
      setError(t(msg("Attachment unavailable")))
      return ""
    }
    if (!isAuthenticated()) {
      setLocalURL(props.attachment.url)
      setState("ready")
      return props.attachment.url
    }
    if (state() === "loading") return ""
    controller?.abort()
    controller = new AbortController()
    setState("loading")
    setError("")
    const result = await fetchConnectorAttachment(
      props.attachment.url,
      controller.signal
    )
    if (result.err) {
      if (result.err.name !== "AbortError") {
        setError(result.err.message)
        setState("error")
      }
      return ""
    }
    objectURL = URL.createObjectURL(result.ok)
    setLocalURL(objectURL)
    setState("ready")
    return objectURL
  }

  const download = async () => {
    const href = await load()
    if (!href) return
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = props.attachment.name || "attachment"
    anchor.rel = "noopener"
    anchor.click()
  }

  onMount(() => {
    if (props.attachment.type === "file") return
    if (!isAuthenticated()) {
      void load()
      return
    }
    if (typeof IntersectionObserver === "undefined") {
      void load()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          void load()
        }
      },
      { rootMargin: "240px" }
    )
    if (root) observer.observe(root)
    onCleanup(() => observer.disconnect())
  })

  onCleanup(() => {
    controller?.abort()
    if (objectURL) URL.revokeObjectURL(objectURL)
  })

  const label = () => connectorAttachmentLabel(props.attachment)
  return (
    <div
      ref={(element) => {
        root = element
      }}
      class="v2-connector-attachment"
      classList={{ "is-file": props.attachment.type === "file" }}
    >
      <Switch>
        <Match when={state() === "ready" && props.attachment.type === "image"}>
          <a
            class="v2-connector-attachment-image-link"
            href={localURL()}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t(msg("Open image attachment"))}
          >
            <img
              class="v2-connector-attachment-image"
              src={localURL()}
              alt={props.attachment.name || t(msg("Image attachment"))}
              loading="lazy"
            />
          </a>
        </Match>
        <Match when={state() === "ready" && props.attachment.type === "video"}>
          <video
            class="v2-connector-attachment-video"
            src={localURL()}
            controls
            preload="metadata"
            aria-label={props.attachment.name || t(msg("Video attachment"))}
          />
        </Match>
        <Match when={state() === "ready" && props.attachment.type === "audio"}>
          <audio
            class="v2-connector-attachment-audio"
            src={localURL()}
            controls
            preload="metadata"
            aria-label={props.attachment.name || t(msg("Audio attachment"))}
          />
        </Match>
        <Match when={props.attachment.type === "file"}>
          <button
            type="button"
            class="v2-connector-attachment-chip"
            disabled={state() === "loading"}
            onClick={() => void download()}
            title={error() || t(msg("Download attachment"))}
          >
            <Show
              when={state() !== "loading"}
              fallback={
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
              }
            >
              <AttachmentIcon type={props.attachment.type} />
            </Show>
            <span>{state() === "error" ? t(msg("Try again")) : label()}</span>
          </button>
        </Match>
        <Match when={state() === "error"}>
          <button
            type="button"
            class="v2-connector-attachment-state is-error"
            onClick={() => void load()}
            title={error()}
          >
            <AttachmentIcon type={props.attachment.type} />
            <span>{t(msg("Attachment unavailable · Try again"))}</span>
          </button>
        </Match>
        <Match when={true}>
          <span
            class="v2-connector-attachment-state"
            role="status"
            aria-label={t(msg("Loading attachment"))}
          >
            <Loader2 size={14} class="animate-spin" aria-hidden="true" />
            <span>{t(msg("Loading attachment…"))}</span>
          </span>
        </Match>
      </Switch>
    </div>
  )
}

/** One platform message row — the ConnectorTranscript-styled bubble. */
const PlatformMessageRow: Component<{ item: ConnectorPlatformItem }> = (
  props
) => {
  const t = useT()
  const item = () => props.item
  const senderName = () => item().message.senderName || item().message.senderId
  return (
    <div
      class="connector-message"
      classList={{
        "is-own": item().message.isFromSelf,
        "is-continuation": item().continuation,
        "is-unattributed": !senderName() && !item().message.isFromSelf,
      }}
    >
      <Show
        when={
          senderName() && !item().continuation && !item().message.isFromSelf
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
            senderName() && !item().continuation && !item().message.isFromSelf
          }
        >
          <span
            class="connector-speaker"
            data-accent={speakerAccent(senderName())}
          >
            {senderName()}
          </span>
        </Show>
        {/* Attachment-only messages (text "") skip the bubble entirely —
            their attachments stand alone. */}
        <Show when={connectorMessageHasText(item().message)}>
          <div class="connector-bubble">
            <span class="sr-only">
              {item().message.isFromSelf ? t(msg("You")) : senderName()}
              {": "}
            </span>
            <MarkdownRenderer>{item().message.text}</MarkdownRenderer>
            <span class="v2-connector-hover-time" aria-hidden="true">
              {connectorTimeLabel(item().sentAt)}
            </span>
          </div>
        </Show>
        <For each={connectorMessageAttachments(item().message)}>
          {(attachment) => <ConnectorAttachmentView attachment={attachment} />}
        </For>
        <Show when={item().endOfRun}>
          <time
            class="v2-connector-time"
            classList={{ "is-own": item().message.isFromSelf }}
            datetime={item().message.sentAt}
          >
            {connectorTimeLabel(item().sentAt)}
          </time>
        </Show>
      </div>
    </div>
  )
}

/**
 * One private user↔Ditto exchange: an inset "private rail" card, visually
 * segregated from the platform stream so it can never be mistaken for a
 * platform message. The user's prompt sits right-aligned inside the card; the
 * Ditto response carries the glyph avatar. While `pending` and the response is
 * still empty, an animated "Ditto is thinking…" placeholder holds the spot.
 */
const PrivateExchangeCard: Component<{ item: ConnectorPrivateItem }> = (
  props
) => {
  const t = useT()
  const exchange = () => props.item.exchange
  return (
    <article
      class="v2-connector-private"
      data-testid="private-exchange"
      aria-label={t(msg("Private exchange with Ditto"))}
    >
      <div class="v2-connector-private-chip">
        <V2Glyph size={12} />
        <span>{t(msg("Private · Ditto"))}</span>
      </div>
      <div class="v2-connector-private-prompt">
        <span class="sr-only">
          {t(msg("You, privately to Ditto"))}
          {": "}
        </span>
        <MarkdownRenderer>{exchange().prompt}</MarkdownRenderer>
      </div>
      <div class="v2-connector-private-response">
        <span class="v2-connector-private-avatar" aria-hidden="true">
          <V2Glyph
            size={18}
            thinking={!!exchange().pending && !exchange().response}
          />
        </span>
        <div class="v2-connector-private-answer">
          <Show
            when={exchange().response}
            fallback={
              <p class="v2-connector-private-thinking" role="status">
                {t(msg("Ditto is thinking…"))}
              </p>
            }
          >
            <span class="sr-only">
              {t(msg("Ditto"))}
              {": "}
            </span>
            <MarkdownRenderer>{exchange().response}</MarkdownRenderer>
          </Show>
        </div>
      </div>
      <div class="v2-connector-private-meta">
        <Show when={exchange().tokenUsage}>
          {(usage) => <TokenUsageDisplay usage={usage()} />}
        </Show>
        <time
          class="v2-connector-time v2-connector-private-time"
          // props.item.sentAt (not exchange().sentAt): the builder coerces the
          // cache-rehydrated ISO-string case back into a Date.
          datetime={props.item.sentAt.toISOString()}
        >
          {connectorTimeLabel(props.item.sentAt)}
        </time>
      </div>
    </article>
  )
}

const V2ConnectorChatSurface: Component<V2ConnectorChatSurfaceProps> = (
  props
) => {
  const t = useT()
  const platform = () =>
    connectorPlatformForProvider(props.session.metadata?.provider)
  const chatLabel = () =>
    withConnectorTitleQualifier(
      props.session.metadata?.chat || props.session.title,
      props.titleQualifier
    )
  const providerLabel = () =>
    props.session.metadata?.connector || PLATFORM_LABEL[platform()]

  const connectorsEnabled = useFeature(FLAG_CHAT_CONNECTORS)
  const sendFlagEnabled = useFeature(FLAG_CHAT_CONNECTORS_SEND)

  // Composer draft, declared ahead of the hooks and the stream because the
  // failed-send restores below and the live `@ditto` prefix detection both
  // feed off it.
  const [draft, setDraft] = createSignal("")
  // Files staged for the next thread send: pasted, picked, or dropped.
  const [files, setFiles] = createSignal<File[]>([])
  const [threadRetry, setThreadRetry] = createSignal<{
    actionId: string
    sessionID: string
    text: string
  } | null>(null)
  const [discordPermissionError, setDiscordPermissionError] =
    createSignal(false)
  let fieldRef: HTMLTextAreaElement | undefined
  let fileInputRef: HTMLInputElement | undefined
  const setFieldRef = (element: HTMLTextAreaElement): void => {
    fieldRef = element
  }

  // A failed send restores the draft so the text isn't lost — but only into
  // the thread it targeted, and never over text the user has typed since.
  const restoreDraftAfterSendError = (
    text: string,
    forSessionID: string
  ): boolean => {
    if (forSessionID !== props.session.id) return false
    if (draft().trim().length > 0) return false
    setDraft(text)
    return true
  }

  const restoreThreadDraftAfterSendError = (
    text: string,
    forSessionID: string,
    actionId: string,
    failedFiles: File[],
    error?: unknown
  ) => {
    if (forSessionID === props.session.id && failedFiles.length > 0) {
      setFiles((current) => (current.length > 0 ? current : [...failedFiles]))
    }
    const restored = restoreDraftAfterSendError(text, forSessionID)
    if (restored) {
      // Preserve the idempotency key alongside the restored text. If the
      // provider accepted the send but the response was lost, submitting this
      // unchanged draft again replays the receipt instead of double-posting.
      setThreadRetry({ actionId, sessionID: forSessionID, text: text.trim() })
    }
    if (
      forSessionID !== props.session.id ||
      platform() !== "discord" ||
      !isDiscordWebhookPermissionError(error)
    ) {
      return
    }
    setDiscordPermissionError(true)
    return {
      label: t(msg("Copy invite link")),
      onClick: () => void copyDiscordInviteLink(),
    }
  }

  const thread = useConnectorMessages(() => props.session.id, {
    onSendError: restoreThreadDraftAfterSendError,
  })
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
  const threadSendDisclosure = createMemo(() => {
    if (!composer().enabled) return ""
    return connection()?.capabilities?.sendHint.trim() ?? ""
  })
  const discordInviteLink = createMemo(() =>
    platform() === "discord" ? discordBotInviteURL() : ""
  )

  const copyDiscordInviteLink = async (): Promise<void> => {
    if (await copyTextToClipboard(discordInviteLink())) {
      toast.success(t(msg("Discord invite link copied")))
      return
    }
    toast.error(t(msg("Couldn't copy the Discord invite link")))
  }
  // Private "silent Ditto" exchanges on this same session (memory pairs, the
  // normal Ditto prompt flow) — nothing here touches the platform send path.
  const dittoChat = useConnectorDittoChat(() => props.session.id, {
    onSendError: restoreDraftAfterSendError,
  })

  const items = createMemo(() => {
    const privateExchanges = [...dittoChat.exchanges()]
    const pending = dittoChat.pendingExchange()
    if (pending) privateExchanges.push(pending)
    return buildConnectorThreadItems(thread.messages(), privateExchanges)
  })

  // ------------------------------------------------------------- scrolling
  let scrollRef: HTMLDivElement | undefined
  const setScrollRef = (element: HTMLDivElement): void => {
    scrollRef = element
  }
  const [pinned, setPinned] = createSignal(true)
  const [dragging, setDragging] = createSignal(false)
  /**
   * Until this moment, follow the stream's growth to the bottom even if the
   * reader no longer counts as pinned. A just-sent message with an image grows
   * a frame or two AFTER it renders (the picture gets its height on load), and
   * that growth pushes the bubble past the pin threshold — leaving the user
   * looking at the top of the thing they just sent.
   */
  let followSendUntil = 0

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
      if (!pinned() && Date.now() > followSendUntil) return
      setPinned(true)
      scrollToBottom()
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
  // The tracked value also follows the streaming private response (its length
  // changes every chunk, and drops when the pending card settles into the
  // durable pair) so a pinned reader lands exactly on the bottom through the
  // whole stream → settle handoff, not just when the item COUNT changes.
  createEffect(
    on(
      () => {
        const pending = dittoChat.pendingExchange()
        return items().length * 100_000 + (pending?.response.length ?? 0)
      },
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

  // Explicit per-thread mode choice; null = capability-driven default.
  const [chosenMode, setChosenMode] =
    createSignal<ConnectorComposerMode | null>(
      composerModeChoices.get(props.session.id) ?? null
    )
  createEffect(
    on(
      () => props.session.id,
      (id) => {
        setChosenMode(composerModeChoices.get(id) ?? null)
        // A thread switch must not carry the previous thread's draft into the
        // new one (and a failed-send restore for the old thread is already
        // session-guarded above).
        setDraft("")
        setFiles([])
        setThreadRetry(null)
        setDiscordPermissionError(false)
        if (fieldRef) fieldRef.style.height = ""
      },
      { defer: true }
    )
  )

  /**
   * The LIVE composer mode: an `@ditto` draft prefix wins while present, then
   * the user's toggle choice, then the default — Thread when the platform can
   * send, Ditto for read-only threads.
   */
  const mode = createMemo(() =>
    effectiveComposerMode({
      draft: draft(),
      chosen: chosenMode(),
      threadSendAvailable: composer().enabled,
    })
  )

  const chooseMode = (next: ConnectorComposerMode): void => {
    if (next === "thread") {
      if (!composer().enabled) return
      // The toggle is the way back from Ditto mode; a lingering @ditto prefix
      // would override the choice, so switching strips it.
      if (draftHasDittoPrefix(draft())) setDraft(stripDittoPrefix(draft()))
    }
    composerModeChoices.set(props.session.id, next)
    setChosenMode(next)
    fieldRef?.focus()
  }

  /**
   * Files only make sense for the platform thread — Ditto mode is a private
   * text exchange — so staging is refused (with the reason) outside it.
   */
  const attachFiles = (incoming: readonly File[]): void => {
    if (incoming.length === 0) return
    if (mode() === "ditto" || !composer().enabled) {
      toast.error(t(msg("Switch to the thread to send files")))
      return
    }
    const named = incoming.map((file) => {
      const name = connectorPastedFileName(file)
      // A clipboard image has no meaningful filename; rename the File itself so
      // what the recipient sees matches what the composer shows.
      return name === file.name
        ? file
        : new File([file], name, { type: file.type })
    })
    const selection = addConnectorFiles(files(), named, {
      maxFiles: CONNECTOR_SEND_MAX_FILES,
      maxBytes: CONNECTOR_SEND_MAX_BYTES,
    })
    setFiles(selection.files)
    if (selection.rejection) toast.error(selection.rejection)
  }

  const removeFile = (index: number): void => {
    setFiles((current) => current.filter((_, position) => position !== index))
    fieldRef?.focus()
  }

  const canSubmit = (): boolean => {
    if (mode() === "ditto") {
      return !dittoChat.isSending() && draft().trim().length > 0
    }
    if (!composer().enabled || thread.isSending()) return false
    return draft().trim().length > 0 || files().length > 0
  }

  const submit = (): void => {
    const raw = draft()
    if (mode() === "ditto") {
      if (dittoChat.isSending()) return
      const text = draftHasDittoPrefix(raw) ? stripDittoPrefix(raw) : raw.trim()
      if (!text) return
      setThreadRetry(null)
      dittoChat.send(text)
    } else {
      if (!composer().enabled || thread.isSending()) return
      const text = raw.trim()
      const attached = files()
      // An attachment-only message is a real message; only a wholly empty
      // composer is a no-op.
      if (!text && attached.length === 0) return
      const retry = threadRetry()
      const retryActionId =
        retry?.sessionID === props.session.id && retry.text === text
          ? retry.actionId
          : undefined
      setThreadRetry(null)
      setFiles([])
      thread.send(text, { files: attached, retryActionId })
    }
    setDraft("")
    if (fieldRef) fieldRef.style.height = ""
    setPinned(true)
    // Media settles late; hold the bottom while it does.
    followSendUntil = Date.now() + SEND_FOLLOW_MS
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
            {(item) => (
              <li>
                <Show when={item.daySeparator}>
                  <div class="v2-connector-day" role="separator">
                    {item.daySeparator}
                  </div>
                </Show>
                {item.kind === "private" ? (
                  <PrivateExchangeCard item={item} />
                ) : (
                  <PlatformMessageRow item={item} />
                )}
              </li>
            )}
          </For>
        </ol>
      </div>

      <div
        class="v2-connector-composer"
        data-platform={platform()}
        data-mode={mode()}
        data-testid="v2-connector-composer"
        onDragOver={(event) => {
          if (mode() === "ditto" || !composer().enabled) return
          if (!event.dataTransfer?.types.includes("Files")) return
          // Without this the browser navigates away to the dropped file.
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => {
          // Only the drag actually leaving the composer counts; moving between
          // its children fires dragleave too.
          if (event.currentTarget.contains(event.relatedTarget as Node)) return
          setDragging(false)
        }}
        onDrop={(event) => {
          if (!event.dataTransfer?.files.length) return
          event.preventDefault()
          setDragging(false)
          attachFiles([...event.dataTransfer.files])
        }}
        classList={{ "is-dropping": dragging() }}
      >
        <div class="v2-connector-composer-meta">
          <div
            class="v2-connector-mode-toggle"
            role="group"
            aria-label={t(msg("Send to"))}
          >
            <button
              type="button"
              class="v2-connector-mode-option"
              aria-pressed={mode() === "thread"}
              disabled={!composer().enabled}
              title={composer().enabled ? undefined : composer().hint}
              onClick={() => chooseMode("thread")}
              data-testid="composer-mode-thread"
            >
              <ConnectorLogo
                logoKey={props.session.metadata?.logoKey}
                provider={props.session.metadata?.provider}
                size={14}
                aria-hidden="true"
              />
              <span>{t(msg("Thread"))}</span>
            </button>
            <button
              type="button"
              class="v2-connector-mode-option"
              aria-pressed={mode() === "ditto"}
              onClick={() => chooseMode("ditto")}
              data-testid="composer-mode-ditto"
            >
              <V2Glyph size={14} />
              <span>Ditto</span>
            </button>
          </div>
          <Show
            when={mode() === "ditto"}
            fallback={
              <>
                <Show when={!composer().enabled}>
                  <p class="v2-connector-composer-hint" role="status">
                    {composer().hint}
                  </p>
                </Show>
                <Show when={threadSendDisclosure()}>
                  {(disclosure) => (
                    <div
                      class="v2-connector-composer-help"
                      classList={{
                        "is-action-needed": discordPermissionError(),
                      }}
                      role={discordPermissionError() ? "status" : "note"}
                      data-testid="thread-send-disclosure"
                    >
                      <span class="v2-connector-composer-hint">
                        {discordPermissionError()
                          ? t(
                              msg(
                                "Ditto needs Manage Webhooks permission to send here."
                              )
                            )
                          : disclosure()}
                      </span>
                      <Show
                        when={discordPermissionError() && discordInviteLink()}
                      >
                        {(inviteURL) => (
                          <span class="v2-connector-invite-actions">
                            <a
                              class="v2-connector-invite-link"
                              href={inviteURL()}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <span>{t(msg("Invite or update bot"))}</span>
                              <ExternalLink size={13} aria-hidden="true" />
                            </a>
                            <button
                              type="button"
                              class="v2-connector-invite-copy"
                              onClick={() => void copyDiscordInviteLink()}
                              aria-label={t(msg("Copy Discord invite link"))}
                              title={t(msg("Copy Discord invite link"))}
                            >
                              <Copy size={14} aria-hidden="true" />
                            </button>
                          </span>
                        )}
                      </Show>
                    </div>
                  )}
                </Show>
              </>
            }
          >
            <p
              class="v2-connector-private-note"
              role="status"
              data-testid="private-mode-note"
            >
              {t(
                msg(
                  "Private — only you can see this. Nothing is sent to {{target}}."
                ),
                { target: chatLabel() || providerLabel() }
              )}
            </p>
            {/* When Ditto mode is the FALLBACK (platform send unavailable, not
                a user choice), also say why — otherwise the composer silently
                became a private-Ditto composer where the docs promised a
                read-only bar. */}
            <Show when={!composer().enabled}>
              <p
                class="v2-connector-composer-hint"
                role="status"
                data-testid="thread-send-unavailable-hint"
              >
                {composer().hint}
              </p>
            </Show>
          </Show>
        </div>
        <Show when={files().length > 0}>
          <ul
            class="v2-connector-attach-tray"
            aria-label={t(msg("Files to send"))}
            data-testid="composer-attachments"
          >
            <For each={files()}>
              {(file, index) => (
                <li class="v2-connector-attach-chip">
                  <ComposerFilePreview file={file} />
                  <span class="v2-connector-attach-name" title={file.name}>
                    {file.name}
                  </span>
                  <button
                    type="button"
                    class="v2-connector-attach-remove"
                    onClick={() => removeFile(index())}
                    aria-label={t(msg("Remove {{name}}"), { name: file.name })}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <div class="v2-connector-composer-row">
          <input
            ref={(element) => {
              fileInputRef = element
            }}
            class="sr-only"
            type="file"
            multiple
            tabindex="-1"
            aria-hidden="true"
            onChange={(event) => {
              attachFiles([...(event.currentTarget.files ?? [])])
              // Reset so picking the same file twice in a row still fires.
              event.currentTarget.value = ""
            }}
          />
          <Show when={mode() === "thread"}>
            <button
              type="button"
              class="v2-connector-composer-attach"
              disabled={!composer().enabled || thread.isSending()}
              onClick={() => fileInputRef?.click()}
              aria-label={t(msg("Attach files"))}
              title={t(msg("Attach files"))}
              data-testid="composer-attach"
            >
              <Paperclip size={18} aria-hidden="true" />
            </button>
          </Show>
          <div class="v2-connector-composer-fieldwrap">
            <Show when={mode() === "ditto"}>
              <span class="v2-connector-field-glyph" aria-hidden="true">
                <V2Glyph size={16} />
              </span>
            </Show>
            <textarea
              ref={setFieldRef}
              class="v2-connector-composer-field"
              rows="1"
              placeholder={
                mode() === "ditto"
                  ? t(msg("Ask Ditto privately about this chat…"))
                  : connectorComposerPlaceholder(chatLabel())
              }
              aria-label={
                mode() === "ditto"
                  ? t(msg("Ask Ditto privately about this chat…"))
                  : connectorComposerPlaceholder(chatLabel())
              }
              value={draft()}
              onInput={(event) => {
                const next = event.currentTarget.value
                const retry = threadRetry()
                // The retry key belongs only to the exact restored message.
                // Once the user edits it, even editing back to the same text
                // is a new intent and must receive a fresh key.
                if (retry && next !== retry.text) setThreadRetry(null)
                setDraft(next)
                autoGrow(event.currentTarget)
              }}
              onPaste={(event) => {
                const pasted = [...(event.clipboardData?.files ?? [])]
                if (pasted.length === 0) return
                // A screenshot paste carries both an image file and (on some
                // platforms) a junk text/html fallback. Take the files and stop
                // the markup from landing in the draft.
                event.preventDefault()
                attachFiles(pasted)
              }}
              onKeyDown={(event) => {
                // isComposing: Enter during CJK IME composition confirms the
                // candidate, it must not send — same guard as GenUICard's
                // reply field and the main composer.
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.isComposing
                ) {
                  event.preventDefault()
                  submit()
                }
              }}
            />
          </div>
          <button
            type="button"
            class="v2-connector-composer-send"
            onClick={submit}
            disabled={!canSubmit()}
            aria-label={
              mode() === "ditto"
                ? t(msg("Ask Ditto privately"))
                : t(msg("Send message"))
            }
          >
            <Show
              when={
                mode() === "ditto" ? dittoChat.isSending() : thread.isSending()
              }
              fallback={
                <Show
                  when={mode() === "ditto"}
                  fallback={<ArrowUp size={18} aria-hidden="true" />}
                >
                  <V2Glyph size={18} />
                </Show>
              }
            >
              <Loader2 size={18} class="animate-spin" aria-hidden="true" />
            </Show>
          </button>
        </div>
      </div>
    </section>
  )
}

export default V2ConnectorChatSurface
