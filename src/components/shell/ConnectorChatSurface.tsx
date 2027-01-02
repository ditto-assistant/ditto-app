import { removesListItem } from "@/lib/doubleClick"
import {
  isLocalSessionID,
  bridge as localBridge,
  channels as localChannels,
  localConnection,
  localSelection,
  resolveConversationAccountId,
} from "@/desktop/local-chat-state"
import PixelTyping from "@/components/pixel3d/PixelTyping"
import {
  extractLocalMessageId,
  localError,
  localSessionID,
  MAX_DISCORD_ATTACHMENT_BYTES,
  MAX_DISCORD_ATTACHMENTS,
  MAX_DISCORD_TOTAL_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENTS,
  MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
} from "@/desktop/local-chat-model"
import { messageRenderKey } from "@/lib/messageRenderKeys"
import { useLocalConnectorMessages } from "@/desktop/local-chat-transport"
/**
 * Native connector conversation view.
 *
 * Renders a connector-backed external thread (Telegram / Slack / Discord) as
 * one continuous chronological stream of per-message rows — not the legacy
 * per-batch cards — with a provider composer at the bottom. Declared channels
 * and groups use author-led rows; DMs and unknown conversation kinds retain
 * the soft ConnectorTranscript bubbles. Sender grouping, actions and scroll
 * preservation are shared between the two presentations.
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
  createUniqueId,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { createStore, reconcile, snapshot } from "solid-js"
import { Dynamic, Portal } from "@solidjs/web"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import {
  backfillWhatsAppThread,
  CONNECTOR_SEND_MAX_BYTES,
  CONNECTOR_SEND_MAX_FILES,
  type ConnectorAttachment,
  type ConnectorMention,
  type ConnectorMessage,
  type ConnectorParticipant,
  type ConnectorReaction,
  fetchConnectorAttachment,
  hydrateDesktopThread,
  refreshDesktopDiscordAttachments,
  setConnectorTyping,
} from "@/api/connectors"
import {
  discordChannelPrefix,
  discordServerInitials,
  parseDiscordSessionDisplay,
} from "@/lib/discordMedia"
import "./DiscordDirectory.css"
import type { ConnectorSendOrigin } from "@/api/connectorSendOrigins"
import type { Session } from "@/api/sessions"
import type { Memory } from "@/api/memories"
import { withConnectorTitleQualifier } from "@/lib/connectorThreadTitles"
import { createJumpLatestPress } from "@/lib/chat/jumpLatestPress"
import {
  AudioLines,
  Check,
  ChevronDown,
  Copy,
  EllipsisVertical,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Play,
  Reply,
  SmilePlus,
  X,
} from "@/components/shell/AppIcons"
import { ComposerAttachMenu } from "@/components/composer/ComposerAttachMenu"
import ConnectorRecoveryDialog from "./ConnectorRecoveryDialog"
import GroupMeConversationTools, {
  type GroupMeToolRequest,
} from "./GroupMeConversationTools"
import GroupMeRichContent from "./GroupMeRichContent"
import GroupMeMessageText from "./GroupMeMessageText"
import type { GroupMeRichReference } from "@/api/groupme"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { useComposerCamera } from "@/components/composer/useComposerCamera"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { isScrollbarPointerDown } from "@/lib/chat/scrollbarGesture"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { hasRestorableMeta } from "@/lib/composerDrafts"
import {
  captureConnectorPagingAnchor,
  captureConnectorScrollAnchor,
  connectorReaderKey,
  connectorScrollAnchor,
  rememberConnectorScrollAnchor,
  restoreConnectorScrollAnchor,
} from "@/components/shell/connectorScrollMemory"
import type {
  DraftAttachmentRef,
  DraftMeta,
  DraftScope,
} from "@/lib/composerDrafts"
import ConnectorDestinationToggle from "@/components/shell/ConnectorDestinationToggle"
import ComposerFrame from "@/components/shell/ComposerFrame"
import ConnectorSentBy from "@/components/shell/ConnectorSentBy"
import InlineVoiceRecorder from "@/components/InlineVoiceRecorder"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { BrandIcon } from "@/components/shell/Brand"
import { useAudioInputAvailability } from "@/hooks/useAudioInputAvailability"
import { useTelegramLabels } from "@/hooks/useTelegramLabels"
import { telegramContact } from "@/lib/telegramContact"
import { useAuth } from "@/hooks/useAuth"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  useConnectorAutoSync,
  useConnectorConnections,
  useConnectorMessages,
  useConnectorParticipants,
} from "@/hooks/useConnectorMessages"
import { connectorTypingFor, connectorTypingLabel } from "@/lib/connectorTyping"
import {
  connectorReplyProgress,
  replyWaitDeadline,
} from "@/lib/connectorReplyProgress"
import {
  activeConnectorMentions,
  addConnectorFiles,
  applyConnectorMention,
  buildConnectorChatItems,
  connectionForProvider,
  CONNECTOR_QUICK_REACTIONS,
  connectorAttachmentLabel,
  connectorAttachmentTypeForFile,
  connectorComposerPlaceholder,
  connectorComposerState,
  connectorFileRejectionMessage,
  connectorMentionQuery,
  connectorMessageActions,
  connectorMessageAttachments,
  connectorMessageHasText,
  connectorMessageWasEdited,
  connectorPastedFileName,
  connectorPlatformForProvider,
  type ConnectorPlatformItem,
  connectorQuotePreview,
  connectorReactionLabel,
  connectorReplyParent,
  connectorTimeLabel,
  connectorVisibleReactions,
  filterConnectorParticipants,
  formatAttachmentSize,
} from "@/lib/connectorChat"
import {
  type ConnectorReplyThread,
  connectorThreadMessages,
  connectorThreadRootId,
  connectorUsesReplyThreads,
  readSeenReplyThreads,
  splitConnectorReplyThreads,
  unseenReplyThreads,
  withSeenReplyThread,
  writeSeenReplyThreads,
} from "@/lib/connectorReplyThreads"
import { downloadBlob } from "@/lib/artifactDownloads"
import {
  connectorReactionCanAdd,
  connectorReactionIdentity,
  discordReactionImageUrl,
  groupMeReactionSprite,
  parseDiscordReactionKey,
  parseGroupMeReactionKey,
} from "@/lib/connectorReactionIdentity"
import type { ConnectorReactionMode } from "@/lib/connectorReactionReconciliation"
import {
  type ConnectorPlatform,
  normalizePlatformMarkup,
  speakerAccent,
  speakerInitials,
} from "@/lib/connectorTranscript"
import {
  isExpectedConnectorConflict,
  isRequestCancelledError,
  notifyError,
  toUserFacingError,
} from "@/lib/errors"
import { getErrorCode, isConnectorSendRejected } from "@/types/errors"
import {
  GROUPME_MESSAGE_CHARACTERS,
  groupMeMessageParts,
} from "@/lib/groupMeMessageParts"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"
import { useConnectorSendOrigins } from "@/hooks/useConnectorSendOrigins"
import {
  CONNECTOR_LONG_PRESS_MS,
  CONNECTOR_SWIPE_COMMIT_PX,
  CONNECTOR_TAP_SLOP_PX,
  connectorGestureTargetIsInteractive,
  connectorQuickReactionEmoji,
  type ConnectorTapPoint,
  createConnectorSwipeRecognizer,
  createConnectorTapRecognizer,
} from "@/lib/connectorMessageGestures"
import { triggerGestureHaptic } from "@/lib/haptics"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  discordBotInviteURL,
  isDiscordWebhookPermissionError,
} from "@/lib/discordOAuth"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { liveDockObstacleRef } from "@/lib/liveDockObstacles"
import type { JSX } from "@solidjs/web"

const PLATFORM_LABEL: Record<ConnectorPlatform, string> = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  whatsapp: "WhatsApp",
  groupme: "GroupMe",
  googlemessages: "Google Messages",
  unknown: "Chat",
}

/** Reader counts as "at the bottom" (stay pinned) within this many px. */
const PIN_THRESHOLD_PX = 48
/**
 * How many frames the mid-history anchor restore may wait for its row.
 *
 * A remount renders an empty transcript first and the rows land a frame or
 * two later; the container settles a few frames after that. Bounded on
 * purpose — when it runs out, the reader keeps the newest message rather than
 * the surface waiting indefinitely for a row that may never load.
 */
const ANCHOR_RESTORE_FRAMES = 30

/** Within this many px of 0, a scroll position counts as "at the top". */
const TOP_RESET_TOLERANCE_PX = 2

/**
 * How long after the reader's last gesture a top position is taken as theirs.
 * Also the cooldown between unconsented-reset recoveries.
 */
const USER_SCROLL_GRACE_MS = 700

/** Reader gestures that can scroll this container. */
const USER_SCROLL_EVENTS = [
  "wheel",
  "touchstart",
  "touchmove",
  "pointerdown",
  "keydown",
] as const

/** How long a send keeps the view glued to the bottom while media lays out. */
const SEND_FOLLOW_MS = 2000

/**
 * Minimum gap between outbound typing pings. Telegram's own status lasts about
 * six seconds, so this refreshes it with room to spare while collapsing a burst
 * of keystrokes into one request.
 */
const TYPING_PING_INTERVAL_MS = 3500

/**
 * Simulator-only log of what the touch-gesture layer DECIDED.
 *
 * A tap that produces neither a menu nor a reaction is indistinguishable from
 * one that never arrived, and the difference is invisible from outside the
 * component — so the decisions are recorded where they are made, the same way
 * `devMainContentGuard` records shell remounts. Tree-shaken out of production
 * by the `VITE_SIMULATOR` guard; bounded so a long session cannot grow it.
 */
const gestureDecisions: string[] = []
function noteGesture(entry: string): void {
  if (!import.meta.env.VITE_SIMULATOR) return
  gestureDecisions.push(`${Math.round(performance.now())} ${entry}`)
  if (gestureDecisions.length > 60) gestureDecisions.shift()
  ;(
    window as unknown as { __connectorGestureLog?: string[] }
  ).__connectorGestureLog = gestureDecisions
}

/**
 * How long a quick reaction ignores its touch's compatibility click.
 *
 * A touch produces a COMPATIBILITY click tens of milliseconds after the
 * pointer events, and a double tap renders its reaction pill directly under
 * the finger — so that click lands on a pill that did not exist when the
 * finger went down, and the pill's toggle takes the reaction straight back
 * off. Measured in the simulator: one double tap served `["👍", ""]`, an add
 * immediately undone, leaving no pill at all.
 *
 * Removing a pill can also scroll a neighbouring photo under the finger, so
 * the shield must capture on the transcript, not just the reacting row.
 * The legacy ~300ms delay is covered; any fresh input disarms it immediately.
 */
const QUICK_REACTION_CLICK_SHIELD_MS = 500

/**
 * How long after a hold opened the menu a `contextmenu` for that same hold is
 * still treated as its echo (Android fires one ~500ms into a hold) rather than
 * a new request.
 */
const LONG_PRESS_CONTEXTMENU_GRACE_MS = 1500

/** How far a click may sit from the tap before it is a different gesture. */
const CLICK_SHIELD_RADIUS_PX = 32

/**
 * One pending tap and one open menu across the whole transcript.
 *
 * Each row owns its own recognizer, and nothing else arbitrates between them:
 * tapping message A and then message B inside the double-tap window opened
 * BOTH deferred menus, each stealing focus in turn, with the stale one acting
 * on a message the reader has already moved past. These two module-level
 * handles are the arbitration — a row claims them as it arms a tap or opens a
 * menu, and releases them on cleanup.
 */
let activePendingTapAbort: (() => void) | null = null
let activeMenuDismiss: (() => void) | null = null

/** Gap kept between a floating menu and every edge of the usable viewport. */
const MENU_EDGE_GAP_PX = 8

/** One safe-area inset, in px, or 0 where the value is not resolvable. */
const safeAreaInset = (property: string): number => {
  if (typeof document === "undefined") return 0
  const raw = getComputedStyle(document.documentElement).getPropertyValue(
    property
  )
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : 0
}

/**
 * The rectangle a floating menu may occupy.
 *
 * `visualViewport` rather than `innerHeight`: an open keyboard shrinks the
 * VISUAL viewport and leaves the layout one alone, so a menu clamped to
 * `innerHeight` opens behind the keyboard when the composer has focus — which
 * is exactly when someone reaches for a message they are replying to. The
 * safe-area insets keep it clear of the notch and the home indicator; they
 * resolve to 0 wherever the custom properties cannot be read, which is the
 * pre-existing behaviour rather than a regression.
 */
function connectorMenuViewport(): {
  left: number
  top: number
  right: number
  bottom: number
} {
  const visual = typeof window === "undefined" ? null : window.visualViewport
  const width = visual?.width ?? globalThis.innerWidth ?? 0
  const height = visual?.height ?? globalThis.innerHeight ?? 0
  const offsetLeft = visual?.offsetLeft ?? 0
  const offsetTop = visual?.offsetTop ?? 0
  return {
    left:
      offsetLeft +
      safeAreaInset("--app-connector-safe-left") +
      MENU_EDGE_GAP_PX,
    top:
      offsetTop + safeAreaInset("--app-connector-safe-top") + MENU_EDGE_GAP_PX,
    right:
      offsetLeft +
      width -
      safeAreaInset("--app-connector-safe-right") -
      MENU_EDGE_GAP_PX,
    bottom:
      offsetTop +
      height -
      safeAreaInset("--app-connector-safe-bottom") -
      MENU_EDGE_GAP_PX,
  }
}

/**
 * Places one edge of the menu. A menu larger than the space available pins to
 * the near edge rather than being pushed off the far one.
 */
function clampMenuAxis(
  requested: number,
  size: number,
  min: number,
  max: number
): number {
  return Math.max(min, Math.min(requested, Math.max(min, max - size)))
}

// Its stylesheets (ConnectorTranscript.css, ConnectorChat.css) are imported by
// ConnectorChatSkeleton, which ChatFeed loads with the app: this surface loads
// on demand, and importing them here would split them out of the app
// stylesheet and reorder the cascade (DITTO-2802).

/** Most history one open thread will page through to find its first message. */
const THREAD_ROOT_MAX_PAGES = 10
/** A conversation this short after folding replies away loads another page. */
const SHORT_CONVERSATION_ROWS = 12
const SHORT_CONVERSATION_MAX_PAGES = 4

interface ConnectorChatSurfaceProps {
  session: Session
  /** Selects the regular Ditto composer without replacing the connector feed. */
  onOpenDittoChat?: () => void
  privateMode?: boolean
  externalDestinationToggle?: boolean
  privatePendingMessageId?: string | null
  /**
   * A Ditto turn is in flight for this thread: this device's send, or a
   * stream started elsewhere. The surface draws its own rows, so without this
   * the main feed's pending row never shows here (FB-116).
   */
  dittoReplying?: boolean
  hasOlderPrivateMessages?: boolean
  isLoadingOlderPrivateMessages?: boolean
  onLoadOlderPrivateMessages?: () => Promise<unknown>
  privateMessages?: Memory[]
  renderPrivateMessage?: (message: Memory) => JSX.Element
  /**
   * Short qualifier ("Group", "Channel", a short id suffix) appended to the
   * header title when this thread shares its name with another in the same
   * connector folder, so the open thread reads the same as its sidebar row.
   * Absent for the overwhelming majority of threads, which need no qualifier.
   */
  titleQualifier?: string
  /** Starts a local Discord thread from a specific message. */
  onStartLocalThread?: (message: ConnectorMessage) => void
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
  createEffect(
    () => props.file,
    (file) => {
      if (connectorAttachmentTypeForFile(file) !== "image") {
        setPreview("")
        return
      }
      const url = URL.createObjectURL(file)
      setPreview(url)
      return () => {
        URL.revokeObjectURL(url)
      }
    }
  )
  return (
    <Show
      when={preview()}
      fallback={
        <span class="connector-attach-glyph" aria-hidden="true">
          <AttachmentIcon type={type()} />
        </span>
      }
    >
      <img class="connector-attach-thumb" src={preview()} alt="" />
    </Show>
  )
}

type AttachmentLoadState = "idle" | "loading" | "ready" | "error"

/**
 * Provider media with a direct public URL can render normally. Media behind a
 * relative Ditto URL is fetched with Firebase auth and converted to a
 * short-lived local blob URL. Images load near the viewport. Video, audio and
 * files wait for a click, because the whole file has to arrive before any of it
 * can be used, and scrolling past one must not download it.
 *
 * A URL that resolves but does not decode is handled too. A chat app can hand
 * out a link only a browser carrying that app's own session can open, and the
 * default rendering of that is the browser's broken-image icon with the
 * filename beside it — which is what Slack attachments looked like in a Ditto
 * thread. Whatever the cause, media that fails to load becomes the same
 * retryable "unavailable" chip as a failed fetch. Successfully fetched bytes
 * remain downloadable even when the browser cannot decode their format.
 */
type LocalDiscordAttachmentContext = {
  service?: "discord" | "googlemessages"
  accountId: string
  channelId: string
  messageId: string
}

function isDiscordCDNURL(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "cdn.discordapp.com" ||
        parsed.hostname === "media.discordapp.net")
    )
  } catch {
    return false
  }
}

function isLocalGoogleMediaURL(url: string): boolean {
  return url.startsWith("local-media://googlemessages/")
}

async function fetchLocalDiscordAttachmentBlob(
  url: string,
  ctx: LocalDiscordAttachmentContext,
  fallbackName?: string,
  fallbackContentType?: string
): Promise<{ blob: Blob; filename: string; contentType: string }> {
  const fetcher = localBridge()?.channelFetchAttachment
  if (!fetcher) {
    throw new Error("Local attachment download is unavailable")
  }
  const service =
    ctx.service || (isLocalGoogleMediaURL(url) ? "googlemessages" : "discord")
  const result = await fetcher(
    service,
    url,
    ctx.accountId,
    ctx.channelId,
    ctx.messageId
  )
  const rawBytes = result.bytes
  const bytes =
    rawBytes instanceof Uint8Array
      ? rawBytes
      : new Uint8Array(rawBytes as ArrayBufferLike)
  const blobPart: BlobPart =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes)
  const contentType =
    result.contentType || fallbackContentType || "application/octet-stream"
  return {
    blob: new Blob([blobPart], { type: contentType }),
    filename: fallbackName || result.filename || "attachment",
    contentType,
  }
}

export const ConnectorAttachmentView: Component<{
  attachment: ConnectorAttachment
  localDiscord?: LocalDiscordAttachmentContext
  refreshDiscordUrl?: (url: string) => Promise<string | null>
  onImageClick?: (url: string) => void
  onImageReady?: (url: string) => void
  imageLabel?: string
}> = (props) => {
  const t = useT()
  const modal = useModal()
  const { setMediaUrl } = useMediaViewer()
  const [state, setState] = createSignal<AttachmentLoadState>("idle")
  const [localURL, setLocalURL] = createSignal("")
  const [error, setError] = createSignal("")

  const canFetchViaLocalDiscord = (url = localURL() || props.attachment.url) =>
    !!props.localDiscord?.accountId &&
    !url.startsWith("blob:") &&
    (isDiscordCDNURL(url) || isLocalGoogleMediaURL(url)) &&
    !!localBridge()?.channelFetchAttachment

  /** Opens media in the app's viewer instead of navigating away. */
  const openMedia = (url: string): void => {
    if (!url) return
    const ctx = props.localDiscord
    const useLocalDownload = canFetchViaLocalDiscord(url) && !!ctx
    const hasMetadata =
      useLocalDownload ||
      !!props.attachment.contentType ||
      typeof props.attachment.size === "number"
    if (hasMetadata) {
      setMediaUrl(url, {
        ...(props.attachment.name ? { filename: props.attachment.name } : {}),
        ...(props.attachment.contentType
          ? { contentType: props.attachment.contentType }
          : {}),
        ...(typeof props.attachment.size === "number"
          ? { sizeBytes: props.attachment.size }
          : {}),
        ...(useLocalDownload
          ? {
              onDownload: async () => {
                const fetched = await fetchLocalDiscordAttachmentBlob(
                  url,
                  ctx,
                  props.attachment.name,
                  props.attachment.contentType
                )
                downloadBlob(fetched.blob, fetched.filename)
              },
            }
          : {}),
      })
    } else {
      setMediaUrl(url)
    }
    track("media", { action: "view", context: "connector_attachment" })
    modal.createOpenHandler(ModalId.imageViewer)()
  }
  const [root, setRoot] = createSignal<HTMLDivElement | undefined>()
  let objectURL = ""
  let localBlob: Blob | undefined
  let localFilePromise:
    | Promise<{ blob: Blob; filename: string; contentType: string } | undefined>
    | undefined
  let controller: AbortController | undefined
  let refreshedOnce = false
  let refreshToken = 0

  const isAuthenticated = () => props.attachment.url.startsWith("/api/")
  const isLocalGoogleMedia = () => isLocalGoogleMediaURL(props.attachment.url)
  const requiresAsyncFetch = () => isAuthenticated() || isLocalGoogleMedia()
  const loadsOnPlay = () =>
    (props.attachment.type === "video" || props.attachment.type === "audio") &&
    requiresAsyncFetch()
  // Memoized primitive key: Solid 2 re-runs createEffect whenever its compute
  // function's dependencies notify unless the tracked signal is memoized. A
  // memo deduplicates identical (type, url) pairs so transcript reconciliation
  // never aborts in-flight downloads or revokes playing video blob URLs.
  const attachmentKey = createMemo(
    () => `${props.attachment.type}\0${props.attachment.url}`
  )

  const load = async (reset = false): Promise<string> => {
    if (!reset && localURL()) return localURL()
    if (!props.attachment.url) {
      setState("error")
      setError(t(msg("Attachment unavailable")))
      return ""
    }
    if (isLocalGoogleMedia()) {
      const ctx = props.localDiscord
      if (!ctx?.accountId || !localBridge()?.channelFetchAttachment) {
        setState("error")
        setError(t(msg("Attachment unavailable")))
        return ""
      }
      if (!reset && state() === "loading") return ""
      const token = ++refreshToken
      setState("loading")
      setError("")
      try {
        const fetched = await fetchLocalDiscordAttachmentBlob(
          props.attachment.url,
          ctx,
          props.attachment.name,
          props.attachment.contentType
        )
        if (token !== refreshToken) return ""
        localBlob = fetched.blob
        if (objectURL) URL.revokeObjectURL(objectURL)
        objectURL = URL.createObjectURL(fetched.blob)
        setLocalURL(objectURL)
        setState("ready")
        props.onImageReady?.(objectURL)
        return objectURL
      } catch (err) {
        if (token !== refreshToken) return ""
        setError(localError(err) || t(msg("Attachment unavailable")))
        setState("error")
        return ""
      }
    }
    if (!isAuthenticated()) {
      setLocalURL(props.attachment.url)
      setState("ready")
      props.onImageReady?.(props.attachment.url)
      return props.attachment.url
    }
    if (!reset && state() === "loading") return ""
    controller?.abort()
    controller = new AbortController()
    const request = controller
    setState("loading")
    setError("")
    const result = await fetchConnectorAttachment(
      props.attachment.url,
      request.signal
    )
    // A reconciled message may replace the URL while this request is pending.
    if (request.signal.aborted || controller !== request) return ""
    if (result.err) {
      if (result.err.name !== "AbortError") {
        setError(result.err.message)
        setState("error")
      }
      return ""
    }
    localBlob = result.ok
    if (objectURL) URL.revokeObjectURL(objectURL)
    objectURL = URL.createObjectURL(result.ok)
    setLocalURL(objectURL)
    setState("ready")
    props.onImageReady?.(objectURL)
    return objectURL
  }

  /**
   * Marks the attachment unloadable. Guarded on the URL that failed so a stale
   * element erroring after a successful retry cannot put the view back. The
   * event carries the element's resolved src, so compare resolved forms —
   * a provider URL is not always already absolute.
   */
  const failed = (url: string): void => {
    const current = localURL()
    if (!current || url !== new URL(current, window.location.href).href) return
    const ctx = props.localDiscord
    const refresher = localBridge()?.channelRefreshAttachments
    const refreshViaBridge =
      ctx?.accountId && refresher
        ? () =>
            refresher(
              "discord",
              [current],
              ctx.accountId,
              ctx.channelId,
              ctx.messageId
            ).then(
              (result) =>
                result?.refreshedUrls?.find(
                  (entry) => entry.original === current && entry.refreshed
                )?.refreshed ||
                result?.refreshedUrls?.[0]?.refreshed ||
                null
            )
        : props.refreshDiscordUrl
          ? () => props.refreshDiscordUrl!(current)
          : undefined
    if (!refreshedOnce && isDiscordCDNURL(current) && refreshViaBridge) {
      refreshedOnce = true
      const token = ++refreshToken
      setState("loading")
      setError("")
      void refreshViaBridge().then(
        (refreshed) => {
          if (token !== refreshToken || !root()?.isConnected) return
          if (
            refreshed &&
            refreshed !== current &&
            isDiscordCDNURL(refreshed)
          ) {
            setLocalURL(refreshed)
            setState("ready")
            props.onImageReady?.(refreshed)
            return
          }
          setError(t(msg("Attachment unavailable")))
          setState("error")
        },
        () => {
          if (token !== refreshToken) return
          setError(t(msg("Attachment unavailable")))
          setState("error")
        }
      )
      return
    }
    setError(t(msg("Attachment unavailable")))
    setState("error")
  }

  /** Retry really re-fetches: the cached blob URL is what load() short-circuits on. */
  const retry = (): void => {
    if (objectURL) {
      URL.revokeObjectURL(objectURL)
      objectURL = ""
    }
    localBlob = undefined
    localFilePromise = undefined
    refreshedOnce = false
    refreshToken += 1
    setLocalURL("")
    setState("idle")
    void load(true)
  }

  const isPDF = () =>
    /\.pdf$/i.test(props.attachment.name.trim()) ||
    props.attachment.contentType?.split(";")[0].trim().toLowerCase() ===
      "application/pdf"

  const loadLocalDiscordFile = async (): Promise<
    { blob: Blob; filename: string; contentType: string } | undefined
  > => {
    const ctx = props.localDiscord
    if (!ctx?.accountId) return undefined
    if (localBlob) {
      return {
        blob: localBlob,
        filename: props.attachment.name || "attachment",
        contentType:
          localBlob.type ||
          props.attachment.contentType ||
          "application/octet-stream",
      }
    }
    if (localFilePromise) return localFilePromise
    const token = refreshToken
    setState("loading")
    setError("")
    const run = async (): Promise<
      { blob: Blob; filename: string; contentType: string } | undefined
    > => {
      try {
        const fetched = await fetchLocalDiscordAttachmentBlob(
          localURL() || props.attachment.url,
          ctx,
          props.attachment.name,
          props.attachment.contentType
        )
        if (token !== refreshToken) return undefined
        localBlob = fetched.blob
        setState("ready")
        return fetched
      } catch (err) {
        if (token !== refreshToken) return undefined
        const message = localError(err)
        setError(message)
        setState("error")
        toast.error(message)
        return undefined
      }
    }
    const pending = run().finally(() => {
      if (localFilePromise === pending) localFilePromise = undefined
    })
    localFilePromise = pending
    return pending
  }

  const play = async (): Promise<void> => {
    const href = await load()
    if (!href) return
    flush()
    // The player replaces the play button. Keep keyboard focus on it, unless
    // focus moved elsewhere during the download.
    if (document.activeElement && document.activeElement !== document.body) {
      return
    }
    root()
      ?.querySelector<HTMLMediaElement>("video, audio")
      ?.focus({ preventScroll: true })
  }

  const openFile = async () => {
    if (!isPDF()) return download()
    if (canFetchViaLocalDiscord(props.attachment.url)) {
      const fetched = await loadLocalDiscordFile()
      if (!fetched || !root()?.isConnected) return
      const viewerURL = URL.createObjectURL(fetched.blob)
      setMediaUrl(viewerURL, {
        ownedObjectURL: true,
        contentType: "application/pdf",
        filename: fetched.filename,
        sizeBytes: props.attachment.size ?? fetched.blob.size,
      })
      track("media", { action: "view", context: "connector_attachment" })
      modal.createOpenHandler(ModalId.imageViewer)()
      return
    }
    const href = await load()
    if (!href || !root()?.isConnected || href !== localURL()) return
    const viewerURL = localBlob ? URL.createObjectURL(localBlob) : href
    setMediaUrl(viewerURL, {
      ownedObjectURL: !!localBlob,
      contentType: "application/pdf",
      filename: props.attachment.name,
      sizeBytes: props.attachment.size,
    })
    track("media", { action: "view", context: "connector_attachment" })
    modal.createOpenHandler(ModalId.imageViewer)()
  }

  const download = async () => {
    if (canFetchViaLocalDiscord(props.attachment.url)) {
      const fetched = await loadLocalDiscordFile()
      if (!fetched) return
      downloadBlob(fetched.blob, fetched.filename)
      return
    }
    const href = await load()
    if (!href) return
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = props.attachment.name || "attachment"
    anchor.rel = "noopener"
    anchor.click()
  }

  createEffect(attachmentKey, (key) => {
    controller?.abort()
    controller = undefined
    if (objectURL) URL.revokeObjectURL(objectURL)
    objectURL = ""
    localBlob = undefined
    localFilePromise = undefined
    refreshedOnce = false
    refreshToken += 1
    setLocalURL("")
    setState("idle")
    setError("")
    const separator = key.indexOf("\0")
    const type = key.slice(0, separator)
    const url = key.slice(separator + 1)
    if (type === "file") return
    const needsFetch = url.startsWith("/api/") || isLocalGoogleMediaURL(url)
    if (needsFetch && type !== "image") return
    if (!needsFetch || typeof IntersectionObserver === "undefined") {
      untrack(() => {
        void load(true)
      })
    }
  })

  const observeTarget = createMemo(() =>
    props.attachment.type === "image" &&
    requiresAsyncFetch() &&
    state() === "idle" &&
    typeof IntersectionObserver !== "undefined"
      ? root()
      : undefined
  )

  createEffect(observeTarget, (element) => {
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          void load(true)
        }
      },
      { rootMargin: "240px" }
    )
    observer.observe(element)
    return () => observer.disconnect()
  })

  onCleanup(() => {
    refreshToken += 1
    controller?.abort()
    if (objectURL) URL.revokeObjectURL(objectURL)
  })

  const label = () => connectorAttachmentLabel(props.attachment)
  const fileSizeLabel = () => formatAttachmentSize(props.attachment.size)
  return (
    <div
      ref={setRoot}
      class={[
        "connector-attachment",
        {
          "is-file": props.attachment.type === "file",
          "is-image":
            props.attachment.type === "image" &&
            !!props.attachment.url &&
            state() !== "error",
          "is-video-loading":
            props.attachment.type === "video" &&
            !!props.attachment.url &&
            (state() === "idle" || state() === "loading"),
        },
      ]}
    >
      <Switch>
        <Match when={!props.attachment.url}>
          <span
            class="connector-attachment-chip"
            role="status"
            title={t(msg("Attachment unavailable"))}
          >
            <AttachmentIcon type={props.attachment.type} />
            <span>
              {label()} · {t(msg("Attachment unavailable"))}
            </span>
          </span>
        </Match>
        <Match when={state() === "ready" && props.attachment.type === "image"}>
          {/* The viewer, not a new tab: a chat photo opens over the thread the
              same way a Ditto-thread image does, so you can look at it and
              keep your place in the conversation. */}
          <button
            type="button"
            class="connector-attachment-image-link"
            onClick={() =>
              props.onImageClick
                ? props.onImageClick(localURL())
                : openMedia(localURL())
            }
            aria-label={props.imageLabel || t(msg("Open image attachment"))}
          >
            <img
              class="connector-attachment-image"
              src={localURL()}
              alt={props.attachment.name || t(msg("Image attachment"))}
              loading="lazy"
              onError={(event) => failed(event.currentTarget.src)}
            />
          </button>
        </Match>
        <Match when={state() === "ready" && props.attachment.type === "video"}>
          <video
            class="connector-attachment-video"
            src={localURL()}
            controls
            playsinline
            autoplay={loadsOnPlay()}
            preload="metadata"
            aria-label={props.attachment.name || t(msg("Video attachment"))}
            onError={(event) => failed(event.currentTarget.src)}
          />
        </Match>
        <Match when={state() === "ready" && props.attachment.type === "audio"}>
          <audio
            class="connector-attachment-audio"
            src={localURL()}
            controls
            autoplay={loadsOnPlay()}
            preload="metadata"
            aria-label={props.attachment.name || t(msg("Audio attachment"))}
            onError={(event) => failed(event.currentTarget.src)}
          />
        </Match>
        <Match when={props.attachment.type === "file"}>
          <button
            type="button"
            class="connector-attachment-chip"
            disabled={state() === "loading"}
            onClick={() => void openFile()}
            title={
              error() ||
              (isPDF() ? t(msg("Preview PDF")) : t(msg("Download attachment")))
            }
          >
            <Show
              when={state() !== "loading"}
              fallback={
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
              }
            >
              <AttachmentIcon type={props.attachment.type} />
            </Show>
            <span>
              {state() === "error"
                ? t(msg("Try again"))
                : fileSizeLabel()
                  ? `${label()} · ${fileSizeLabel()}`
                  : label()}
            </span>
          </button>
        </Match>
        <Match when={state() === "error"}>
          <Show
            when={
              localURL().startsWith("blob:") ||
              (canFetchViaLocalDiscord(props.attachment.url) &&
                !isLocalGoogleMedia())
            }
          >
            <button
              type="button"
              class="connector-attachment-chip"
              onClick={() => void download()}
              title={t(msg("Preview unavailable. Download the original file."))}
            >
              <AttachmentIcon type={props.attachment.type} />
              <span>
                {t(msg("Download attachment"))}: {label()}
              </span>
            </button>
          </Show>
          <button
            type="button"
            class="connector-attachment-state is-error"
            onClick={retry}
            title={error()}
          >
            <AttachmentIcon type={props.attachment.type} />
            <span>{t(msg("Attachment unavailable · Try again"))}</span>
          </button>
        </Match>
        <Match when={loadsOnPlay()}>
          <button
            type="button"
            class="connector-attachment-state is-play"
            aria-busy={state() === "loading" ? "true" : "false"}
            aria-label={
              props.attachment.type === "video"
                ? t(msg("Play video: {{name}}"), { name: label() })
                : t(msg("Play audio: {{name}}"), { name: label() })
            }
            onClick={() => void play()}
          >
            <Show
              when={state() === "loading"}
              fallback={<Play size={14} aria-hidden="true" />}
            >
              <Loader2 size={14} class="animate-spin" aria-hidden="true" />
            </Show>
            <span>
              {state() === "loading"
                ? t(msg("Loading attachment…"))
                : fileSizeLabel()
                  ? `${label()} · ${fileSizeLabel()}`
                  : label()}
            </span>
          </button>
        </Match>
        <Match when={true}>
          <span
            class="connector-attachment-state"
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

/** A compact, fixed-height image group; each source keeps its own retry state. */
const ConnectorImageCollage: Component<{
  images: ConnectorAttachment[]
  messageId: string
  localDiscord?: LocalDiscordAttachmentContext
  refreshDiscordUrl?: (url: string) => Promise<string | null>
}> = (props) => {
  const t = useT()
  const modal = useModal()
  const viewer = useMediaViewer()
  const [urls, setUrls] = createSignal<string[]>([])
  const extraURLs = new Map<number, string>()
  const extraRequests = new Map<number, AbortController>()
  let disposed = false
  const galleryId = `connector-${props.messageId}`

  const recordExtraURL = (position: number, url: string) => {
    const prev = extraURLs.get(position)
    if (prev && prev !== url) URL.revokeObjectURL(prev)
    extraURLs.set(position, url)
  }

  const imageReady = (index: number, url: string) => {
    setUrls((current) => {
      const next = [...current]
      next[index] = url
      return next
    })
    viewer.updateMediaGalleryItem(galleryId, index, url)
  }

  const fetchGalleryImage = (image: ConnectorAttachment, position: number) => {
    if (urls()[position] || !image.url || extraRequests.has(position)) return
    if (isLocalGoogleMediaURL(image.url)) {
      const ctx = props.localDiscord
      if (!ctx?.accountId || !localBridge()?.channelFetchAttachment) {
        viewer.updateMediaGalleryItem(galleryId, position, "", true)
        return
      }
      const controller = new AbortController()
      extraRequests.set(position, controller)
      void fetchLocalDiscordAttachmentBlob(
        image.url,
        ctx,
        image.name,
        image.contentType
      )
        .then((fetched) => {
          if (disposed || controller.signal.aborted) return
          const url = URL.createObjectURL(fetched.blob)
          recordExtraURL(position, url)
          imageReady(position, url)
        })
        .catch(() => {
          if (!disposed && !controller.signal.aborted)
            viewer.updateMediaGalleryItem(galleryId, position, "", true)
        })
        .finally(() => extraRequests.delete(position))
      return
    }
    if (!image.url.startsWith("/api/")) {
      imageReady(position, image.url)
      return
    }
    const controller = new AbortController()
    extraRequests.set(position, controller)
    void fetchConnectorAttachment(image.url, controller.signal)
      .then((result) => {
        if (disposed || controller.signal.aborted) return
        if (result.err) {
          if (result.err.name === "AbortError") return
          viewer.updateMediaGalleryItem(galleryId, position, "", true)
          return
        }
        const url = URL.createObjectURL(result.ok)
        recordExtraURL(position, url)
        imageReady(position, url)
      })
      .catch(() => {
        if (!disposed && !controller.signal.aborted)
          viewer.updateMediaGalleryItem(galleryId, position, "", true)
      })
      .finally(() => extraRequests.delete(position))
  }

  const openGallery = (index: number) => {
    const ctx = props.localDiscord
    viewer.setMediaGallery(
      galleryId,
      props.images.map((image, position) => {
        const resolvedUrl = urls()[position] || ""
        const downloadUrl = resolvedUrl || image.url
        const useLocalDownload =
          !!ctx?.accountId &&
          !downloadUrl.startsWith("blob:") &&
          (isDiscordCDNURL(downloadUrl) ||
            isLocalGoogleMediaURL(downloadUrl)) &&
          !!localBridge()?.channelFetchAttachment
        return {
          url: resolvedUrl,
          filename: image.name || t(msg("Image attachment")),
          contentType: image.contentType || undefined,
          sizeBytes: image.size,
          ...(useLocalDownload
            ? {
                onDownload: async () => {
                  const fetched = await fetchLocalDiscordAttachmentBlob(
                    urls()[position] || image.url,
                    ctx,
                    image.name,
                    image.contentType
                  )
                  downloadBlob(fetched.blob, fetched.filename)
                },
              }
            : {}),
          ...(image.url.startsWith("/api/") || isLocalGoogleMediaURL(image.url)
            ? {
                retry: () =>
                  fetchGalleryImage(props.images[position], position),
              }
            : isDiscordCDNURL(downloadUrl) &&
                ((ctx?.accountId && localBridge()?.channelRefreshAttachments) ||
                  props.refreshDiscordUrl)
              ? {
                  retry: () => {
                    if (disposed) return
                    const currentUrl = urls()[position] || image.url
                    const refresh = localBridge()?.channelRefreshAttachments
                    const run =
                      ctx?.accountId && refresh
                        ? refresh(
                            "discord",
                            [currentUrl],
                            ctx.accountId,
                            ctx.channelId,
                            ctx.messageId
                          ).then(
                            (result) =>
                              result?.refreshedUrls?.find(
                                (entry) =>
                                  entry.original === currentUrl &&
                                  entry.refreshed
                              )?.refreshed ||
                              result?.refreshedUrls?.[0]?.refreshed ||
                              null
                          )
                        : props.refreshDiscordUrl
                          ? props.refreshDiscordUrl(currentUrl)
                          : Promise.resolve(null)
                    void run
                      .then((refreshed) => {
                        if (disposed) return
                        if (
                          refreshed &&
                          refreshed !== currentUrl &&
                          isDiscordCDNURL(refreshed)
                        ) {
                          imageReady(position, refreshed)
                        }
                      })
                      .catch(() => {})
                  },
                }
              : {}),
        }
      }),
      index
    )
    track("media", { action: "view", context: "connector_attachment" })
    modal.createOpenHandler(ModalId.imageViewer)()
    // Offscreen carousel tiles may not have intersected yet. Resolve them for
    // the open gallery so keyboard navigation can reach every original.
    props.images.forEach(fetchGalleryImage)
  }
  onCleanup(() => {
    disposed = true
    extraRequests.forEach((controller) => controller.abort())
    for (const url of extraURLs.values()) URL.revokeObjectURL(url)
    extraURLs.clear()
  })

  return (
    <div
      class="image-collage"
      role="group"
      aria-label={t(msg("{{count}} image attachments"), {
        count: props.images.length,
      })}
    >
      <div class="image-collage-featured">
        <ConnectorAttachmentView
          attachment={props.images[0]}
          localDiscord={props.localDiscord}
          refreshDiscordUrl={props.refreshDiscordUrl}
          onImageReady={(url) => imageReady(0, url)}
          onImageClick={() => openGallery(0)}
          imageLabel={t(msg("Open {{name}}, image {{index}} of {{count}}"), {
            name: props.images[0].name || t(msg("Image attachment")),
            index: 1,
            count: props.images.length,
          })}
        />
      </div>
      <div class="image-collage-strip">
        <For
          each={props.images.slice(1).map((_, index) => index + 1)}
          keyed={(position) => position}
        >
          {(position) => (
            <div class="image-collage-tile">
              <ConnectorAttachmentView
                attachment={props.images[position()]}
                localDiscord={props.localDiscord}
                refreshDiscordUrl={props.refreshDiscordUrl}
                onImageReady={(url) => imageReady(position(), url)}
                onImageClick={() => openGallery(position())}
                imageLabel={t(
                  msg("Open {{name}}, image {{index}} of {{count}}"),
                  {
                    name:
                      props.images[position()].name ||
                      t(msg("Image attachment")),
                    index: position() + 1,
                    count: props.images.length,
                  }
                )}
              />
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

type AttachmentGroup =
  | { kind: "images"; start: number; attachments: ConnectorAttachment[] }
  | { kind: "other"; start: number; attachment: ConnectorAttachment }

function groupConnectorAttachments(
  attachments: ConnectorAttachment[]
): AttachmentGroup[] {
  const groups: AttachmentGroup[] = []
  for (let index = 0; index < attachments.length; ) {
    const attachment = attachments[index]
    if (attachment.type !== "image") {
      groups.push({ kind: "other", start: index, attachment })
      index += 1
      continue
    }
    const start = index
    while (index < attachments.length && attachments[index].type === "image")
      index += 1
    groups.push({
      kind: "images",
      start,
      attachments: attachments.slice(start, index),
    })
  }
  return groups
}

/**
 * Discord lets a person hold several reactions on a message, and a reaction
 * request toggles one of them (backend `reactDesktopDiscordMessage`), so a
 * pill sends its key both ways. Everywhere else a person holds one reaction:
 * a key replaces it and "" clears it.
 */
const connectorReactionMode = (
  platform: ConnectorPlatform | undefined,
  messageId: string
): ConnectorReactionMode =>
  platform === "discord" ||
  (isLocalSessionID(messageId) &&
    messageId.startsWith(localSessionID("discord", "")))
    ? "toggle"
    : "replace"

/** One platform message row — the ConnectorTranscript-styled bubble. */
/** What a message row can do, wired by the surface that owns the mutations. */
interface MessageRowActions {
  /** Replies open a thread here instead of quoting in the composer. */
  repliesInThread?: () => boolean
  provider?: () => string | undefined
  threadKind?: () => string | undefined
  onReply: (message: ConnectorMessage) => void
  onReact: (message: ConnectorMessage, emoji: string) => void
  /** Resolves true once the text is on the clipboard (a toast reports either way). */
  onCopy: (message: ConnectorMessage) => Promise<boolean>
  onEdit: (message: ConnectorMessage) => void
  onDelete: (message: ConnectorMessage, forEveryone: boolean) => void
  onPin?: (message: ConnectorMessage) => void
  onStartThread?: (message: ConnectorMessage) => void
  onOpenGroupMe?: (reference: GroupMeRichReference) => void
  reactionOptions: () => {
    reactions: { emoji: string; title: string }[]
    customAllowed: boolean
  }
}

/**
 * The quoted parent above a reply.
 *
 * Clicking it scrolls to the original, which is the behaviour every chat app
 * has trained people to expect; a parent that is not in the loaded pages
 * renders as a muted quote rather than a dead link.
 */
const ReplyQuote: Component<{
  parent: ConnectorMessage | undefined
  onJump: () => void
}> = (props) => {
  const t = useT()
  const speaker = () =>
    props.parent?.isFromSelf
      ? t(msg("You"))
      : props.parent?.senderName || t(msg("Original message"))
  return (
    <button
      type="button"
      class="connector-reply-quote"
      disabled={!props.parent}
      onClick={() => props.onJump()}
      aria-label={t(msg("Go to the message this replies to"))}
      data-testid="reply-quote"
    >
      <span class="connector-reply-speaker">{speaker()}</span>
      <span class="connector-reply-text">
        {connectorQuotePreview(props.parent)}
      </span>
    </button>
  )
}

/** The way from a message into its Slack thread: "2 replies · 5:39 PM". */
const ReplyThreadLink: Component<{
  thread: ConnectorReplyThread
  unseen: boolean
  onOpen: () => void
}> = (props) => {
  const t = useT()
  const label = () => {
    // Without the root, older replies may not be loaded: claim no count.
    if (!props.thread.complete) return t(msg("View thread"))
    const count = props.thread.replies.length
    return count === 1
      ? t(msg("1 reply"))
      : t(msg("{{count}} replies"), { count })
  }
  const lastReplyAt = () => {
    const at = new Date(props.thread.replies.at(-1)?.sentAt ?? "")
    return at.getTime() ? connectorTimeLabel(at) : ""
  }
  return (
    <button
      type="button"
      class={["connector-thread-link", { "has-new": props.unseen }]}
      onClick={() => props.onOpen()}
      data-testid="reply-thread-link"
    >
      <MessageSquare size={14} aria-hidden="true" />
      <span class="connector-thread-link-count">{label()}</span>
      <Show when={props.unseen}>
        <span class="connector-thread-link-new">{t(msg("New"))}</span>
      </Show>
      <Show when={props.thread.complete && lastReplyAt()}>
        <span class="connector-thread-link-time">{lastReplyAt()}</span>
      </Show>
    </button>
  )
}

/** The reaction pills under a message; tapping one toggles your own. */
const ReactionPills: Component<{
  message: ConnectorMessage
  onReact: (emoji: string) => void
  reactionOptions: MessageRowActions["reactionOptions"]
  platform?: ConnectorPlatform
}> = (props) => {
  const t = useT()
  const pills = createMemo(() =>
    connectorVisibleReactions(props.message.reactions)
  )
  const label = (reaction: ConnectorReaction) => {
    if (parseGroupMeReactionKey(reaction.customEmojiId)) {
      const title = props
        .reactionOptions()
        .reactions.find((choice) => choice.emoji === reaction.customEmojiId)
        ?.title.trim()
      if (title && title !== reaction.customEmojiId) return title
      if (reaction.customEmojiId === "groupme:emoji:1:52") return t(msg("Beer"))
    }
    return connectorReactionLabel(reaction, t)
  }
  return (
    <Show when={pills().length > 0}>
      <div class="connector-reactions" data-testid="message-reactions">
        <For each={pills()}>
          {(reaction) => (
            <button
              type="button"
              class={["connector-reaction", { "is-mine": reaction.byMe }]}
              aria-pressed={reaction.byMe ? "true" : "false"}
              aria-disabled={
                !reaction.byMe && !connectorReactionCanAdd(reaction)
                  ? "true"
                  : "false"
              }
              // The emoji alone is meaningless to a screen reader; the label
              // says what it is and what pressing it does.
              aria-label={
                reaction.byMe
                  ? t(msg("Remove your {{emoji}} reaction ({{count}})"), {
                      emoji: label(reaction),
                      count: String(reaction.count),
                    })
                  : t(msg("React with {{emoji}} ({{count}})"), {
                      emoji: label(reaction),
                      count: String(reaction.count),
                    })
              }
              onClick={() => {
                const messageId = props.message.messageId ?? ""
                if (!messageId) return
                if (reaction.byMe || connectorReactionCanAdd(reaction)) {
                  props.onReact(
                    reaction.byMe &&
                      connectorReactionMode(props.platform, messageId) ===
                        "replace"
                      ? ""
                      : connectorReactionIdentity(reaction)
                  )
                }
              }}
            >
              <Show
                when={groupMeReactionSprite(reaction)}
                fallback={
                  <Show
                    when={discordReactionImageUrl(reaction)}
                    fallback={<span aria-hidden="true">{label(reaction)}</span>}
                  >
                    {(url) => (
                      <img
                        src={url()}
                        alt={
                          parseDiscordReactionKey(reaction.customEmojiId)
                            ?.name || label(reaction)
                        }
                        class="inline-block h-4 w-4 object-contain"
                      />
                    )}
                  </Show>
                }
              >
                {(sprite) => (
                  <span
                    aria-hidden="true"
                    data-testid="groupme-reaction-sprite"
                    style={{
                      display: "inline-block",
                      width: "16px",
                      height: "16px",
                      "background-image": `url("${sprite().url}")`,
                      "background-size": "16px auto",
                      "background-position": `0 ${sprite().offset}px`,
                      "background-repeat": "no-repeat",
                    }}
                  />
                )}
              </Show>
              <span class="connector-reaction-count">{reaction.count}</span>
            </button>
          )}
        </For>
      </div>
    </Show>
  )
}

/**
 * The hover/focus action bar on a message: reply, react, and (for your own
 * messages) edit and delete.
 *
 * It is keyboard reachable rather than hover-only — an action you can only
 * reach with a mouse is an action half the people cannot use.
 */
const MessageActions: Component<{
  message: ConnectorMessage
  actions: MessageRowActions
  contextPoint?: { x: number; y: number }
  onCloseContext: () => void
  restoreContextFocus: () => void
}> = (props) => {
  const t = useT()
  const [editNow, setEditNow] = createSignal(Date.now())
  createEffect(
    () => ({
      message: { ...props.message },
      provider: props.actions.provider?.(),
      threadKind: props.actions.threadKind?.(),
    }),
    ({ message, provider, threadKind }) => {
      const now = Date.now()
      setEditNow(now)
      // Only eligible recent GroupMe rows need a deadline; historical rows
      // allocate no timer and no row polls a clock on an interval.
      if (
        provider?.trim().toLowerCase() !== "groupme" ||
        !connectorMessageActions(message, provider, now, threadKind).canEdit
      )
        return
      const timer = window.setTimeout(
        () => setEditNow(Date.now()),
        Math.max(0, Date.parse(message.sentAt) + 15 * 60 * 1000 - now)
      )
      return () => window.clearTimeout(timer)
    }
  )
  const allowed = () =>
    connectorMessageActions(
      props.message,
      props.actions.provider?.(),
      editNow(),
      props.actions.threadKind?.()
    )
  const [pickerOpen, setPickerOpen] = createSignal(false)
  const [fullPickerOpen, setFullPickerOpen] = createSignal(false)
  const [reactionSearch, setReactionSearch] = createSignal("")
  const [menuOpen, setMenuOpen] = createSignal(false)

  let menu: HTMLDivElement | undefined = undefined
  let picker: HTMLDivElement | undefined = undefined
  let searchInput: HTMLInputElement | undefined = undefined
  let moreButton: HTMLButtonElement | undefined = undefined
  let movingToSearch = false
  const close = (): void => {
    movingToSearch = false
    props.onCloseContext()
    setPickerOpen(false)
    setFullPickerOpen(false)
    setReactionSearch("")
    setMenuOpen(false)
  }
  const openFullPicker = (event: MouseEvent): void => {
    // Removing More removes the focused node. Its focusout is an internal
    // handoff, not an outside dismissal; keep the picker until search owns focus.
    movingToSearch = true
    setMenuOpen(false)
    props.onCloseContext()
    setPickerOpen(true)
    setFullPickerOpen(true)
    // A touch tap opens choices, not the software keyboard. Keyboard users
    // still land in search; a later explicit tap on search may open the IME.
    const focusSearch =
      event.detail === 0 || !window.matchMedia("(pointer: coarse)").matches
    queueMicrotask(() => {
      const target = focusSearch ? searchInput : picker
      target?.focus({ preventScroll: true })
      movingToSearch = false
    })
  }

  createEffect(
    () => ({
      point: props.contextPoint,
      menuOpen: menuOpen(),
      pickerOpen: pickerOpen(),
      fullPickerOpen: fullPickerOpen(),
    }),
    ({ point: requestedPoint, menuOpen, pickerOpen }) => {
      if (!requestedPoint && !menuOpen && !pickerOpen) return
      const syncPickerViewport = (): void => {
        if (!picker?.isConnected) return
        const viewport = connectorMenuViewport()
        // Sit the phone sheet above the composer dock, not over it. The sheet
        // is fixed but lives inside the transcript's stacking context, so the
        // dock's "Reply in <app> / Ask Ditto privately" toggle painted on top
        // of its last row and hid those reactions (DITTO-4061).
        const history = picker
          .closest(".connector-chat")
          ?.querySelector(".connector-chat-scroll")
          ?.getBoundingClientRect()
        if (history && history.height > 0) {
          viewport.bottom = Math.min(
            viewport.bottom,
            history.bottom - MENU_EDGE_GAP_PX
          )
        }
        const height = Math.max(1, viewport.bottom - viewport.top)
        picker.style.setProperty(
          "--app-connector-picker-left",
          `${(viewport.left + viewport.right) / 2}px`
        )
        picker.style.setProperty(
          "--app-connector-picker-bottom",
          `${Math.max(12, window.innerHeight - viewport.bottom + 4)}px`
        )
        picker.style.setProperty(
          "--app-connector-picker-width",
          `${Math.max(1, viewport.right - viewport.left - 8)}px`
        )
        picker.style.setProperty(
          "--app-connector-picker-max-height",
          `${Math.min(420, Math.max(120, height / 2), height)}px`
        )
      }
      /**
       * The menu's size, captured ONCE when it first places.
       *
       * Re-measuring inside `place()` on every transcript scroll event forced a
       * synchronous layout per scroll — a read followed by two style writes —
       * on the surface this repo already tracks for input latency, in the one
       * state an active chat is always in (`scrollToBottom()` on every inbound
       * message while pinned). The menu's size does not change while it is
       * open, so one measurement serves every re-anchor.
       */
      let menuSize: { width: number; height: number } | undefined
      let transcriptBounds: { top: number; bottom: number } | undefined
      /** Places the menu at a point, clamped to the usable viewport. */
      const place = (point: { x: number; y: number }): void => {
        const element = menu
        if (!element?.isConnected) return
        const viewport = connectorMenuViewport()
        if (!menuSize) {
          const history = moreButton
            ?.closest(".connector-chat")
            ?.querySelector(".connector-chat-scroll")
            ?.getBoundingClientRect()
          if (history && history.height > 0) transcriptBounds = history
        }
        // Keep the input and destination controls available for outside-tap
        // dismissal. Long menus scroll within the transcript's visible area.
        if (transcriptBounds) {
          viewport.top = Math.max(
            viewport.top,
            transcriptBounds.top + MENU_EDGE_GAP_PX
          )
          viewport.bottom = Math.min(
            viewport.bottom,
            transcriptBounds.bottom - MENU_EDGE_GAP_PX
          )
        }
        if (!menuSize) {
          element.style.maxHeight = `${Math.max(1, viewport.bottom - viewport.top)}px`
          const rect = element.getBoundingClientRect()
          menuSize = { width: rect.width, height: rect.height }
        }
        element.style.left = `${clampMenuAxis(point.x, menuSize.width, viewport.left, viewport.right)}px`
        element.style.top = `${clampMenuAxis(point.y, menuSize.height, viewport.top, viewport.bottom)}px`
      }
      // Resolved PER EVENT rather than captured once: if the transcript
      // remounts while a menu is open, a node captured here goes stale,
      // `event.target === scroller` stops matching, and every scroll falls
      // through to dismiss — reinstating the open-and-vanish behaviour this was
      // written to remove.
      let scrollBase = 0
      let placedAt: { x: number; y: number } | undefined
      queueMicrotask(() => {
        syncPickerViewport()
        const element = menu
        const anchor = moreButton?.getBoundingClientRect()
        const point =
          requestedPoint ??
          (anchor ? { x: anchor.left, y: anchor.bottom } : undefined)
        if (!point || !element?.isConnected) return
        placedAt = point
        scrollBase =
          document.querySelector<HTMLElement>(".connector-chat-scroll")
            ?.scrollTop ?? 0
        place(point)
        // The first TOP-LEVEL menuitem, not the first one in DOM order: the
        // reaction bar now sits above the actions, so `[role="menuitem"]` alone
        // focused "React with 👍" and a keyboard user pressing Enter after
        // ContextMenu/Shift+F10 sent a reaction to a live chat instead of
        // opening Reply.
        const firstAction =
          element.querySelector<HTMLElement>(':scope > [role="menuitem"]') ??
          element.querySelector<HTMLElement>('[role="menuitem"]')
        firstAction?.focus()
      })
      const dismiss = (event: Event): void => {
        if (
          menu?.contains(event.target as Node) ||
          picker?.contains(event.target as Node) ||
          moreButton?.contains(event.target as Node)
        )
          return
        close()
      }
      const onScroll = (event: Event): void => {
        if (
          menu?.contains(event.target as Node) ||
          picker?.contains(event.target as Node)
        )
          return
        // Focusing search can pan the document as the keyboard opens. This is
        // not an outside tap; keep the sheet and its search text in place.
        if (fullPickerOpen()) {
          syncPickerViewport()
          return
        }
        // Re-anchor rather than dismiss when the TRANSCRIPT scrolls. In an
        // active chat `scrollToBottom()` runs on every inbound message, so
        // closing here meant the menu opened and vanished within a frame and
        // the gesture again did nothing — the exact failure the deferred-tap
        // re-anchor was introduced to remove.
        const scrollTarget = event.target as HTMLElement | null
        if (scrollTarget?.classList?.contains("connector-chat-scroll")) {
          if (placedAt) {
            const delta = scrollTarget.scrollTop - scrollBase
            scrollBase = scrollTarget.scrollTop
            placedAt = { x: placedAt.x, y: placedAt.y - delta }
            place(placedAt)
          }
          // The quick picker is positioned inside its message row and already
          // travels with it. It has no fixed menu point to re-anchor, but the
          // same transcript scroll must not dismiss it before a choice is made.
          return
        }
        dismiss(event)
      }
      const onViewportChange = (event: Event): void => {
        syncPickerViewport()
        // A keyboard opening/closing or a rotation changes the available box,
        // not the user's intent to pick a reaction. Re-clamp instead of closing.
        if (event.type === "resize") {
          menuSize = undefined
          transcriptBounds = undefined
        }
        if (placedAt) place(placedAt)
      }
      const visual = window.visualViewport
      document.addEventListener("pointerdown", dismiss)
      document.addEventListener("scroll", onScroll, true)
      window.addEventListener("resize", onViewportChange)
      visual?.addEventListener("resize", onViewportChange)
      visual?.addEventListener("scroll", onViewportChange)
      return () => {
        document.removeEventListener("pointerdown", dismiss)
        document.removeEventListener("scroll", onScroll, true)
        window.removeEventListener("resize", onViewportChange)
        visual?.removeEventListener("resize", onViewportChange)
        visual?.removeEventListener("scroll", onViewportChange)
      }
    }
  )

  const reactionChoices = createMemo(() => {
    const query = reactionSearch().trim().toLocaleLowerCase()
    const choices = props.actions.reactionOptions().reactions
    return query
      ? choices.filter(
          (choice) =>
            choice.emoji.includes(query) ||
            choice.title.toLocaleLowerCase().includes(query)
        )
      : choices
  })
  const quickReactionChoices = createMemo(() =>
    props.actions
      .reactionOptions()
      .reactions.filter((choice) =>
        CONNECTOR_QUICK_REACTIONS.includes(choice.emoji as never)
      )
  )
  const isGroupMe = () =>
    props.actions.provider?.()?.trim().toLowerCase() === "groupme"
  const customChoice = (value: string) =>
    isGroupMe() && !!parseGroupMeReactionKey(value)

  // Copy confirms in place (Check icon), like the agent chat's copy button;
  // the toast from `onCopy` still reports success or failure.
  const [copied, setCopied] = createSignal(false)
  let copyRun = 0
  let copiedTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(copiedTimer))
  createEffect(
    () => [props.message.text, props.message.messageId],
    () => {
      clearTimeout(copiedTimer)
      setCopied(false)
    }
  )
  const copy = (): void => {
    const target = props.message
    const targetText = target.text
    const targetID = target.messageId
    const run = ++copyRun
    void props.actions.onCopy(target).then((ok) => {
      if (
        run !== copyRun ||
        targetText !== props.message.text ||
        targetID !== props.message.messageId
      )
        return
      // A failed write already shows an error toast; never claim "Copied!",
      // including a check left over from an earlier successful copy.
      clearTimeout(copiedTimer)
      setCopied(ok)
      if (ok) copiedTimer = setTimeout(() => setCopied(false), 1500)
    })
  }
  const canCopy = () => connectorMessageHasText(props.message)

  return (
    <Show when={canCopy() || allowed().canReply || allowed().canReact}>
      <div
        class="connector-message-actions"
        data-testid="message-actions"
        onFocusOut={(event) => {
          if (movingToSearch) return
          // Closing on focus leaving the whole bar (not on moving between its
          // own buttons) is what lets Tab walk the menu without it vanishing.
          if (event.currentTarget.contains(event.relatedTarget as Node)) return
          if (menu?.contains(event.relatedTarget as Node)) return
          if (!props.contextPoint) close()
        }}
      >
        <Show when={allowed().canReact}>
          <button
            type="button"
            class="connector-message-action"
            aria-label={t(msg("Add a reaction"))}
            aria-expanded={pickerOpen() ? "true" : "false"}
            onClick={() => {
              setMenuOpen(false)
              setFullPickerOpen(false)
              setPickerOpen(!pickerOpen())
            }}
            data-testid="action-react"
          >
            <SmilePlus size={15} aria-hidden="true" />
          </button>
        </Show>
        <Show when={allowed().canReply}>
          <button
            type="button"
            class="connector-message-action"
            aria-label={
              props.actions.repliesInThread?.()
                ? t(msg("Reply in thread"))
                : t(msg("Reply to this message"))
            }
            onClick={() => {
              close()
              props.actions.onReply(props.message)
            }}
            data-testid="action-reply"
          >
            <Reply size={15} aria-hidden="true" />
          </button>
        </Show>
        <Show when={canCopy()}>
          <button
            type="button"
            class="connector-message-action"
            aria-label={copied() ? t(msg("Copied!")) : t(msg("Copy message"))}
            onClick={copy}
            data-testid="action-copy-inline"
          >
            <Show
              when={copied()}
              fallback={<Copy size={15} aria-hidden="true" />}
            >
              <Check size={15} aria-hidden="true" />
            </Show>
          </button>
        </Show>
        <Show
          when={
            allowed().canEdit ||
            allowed().canDelete ||
            allowed().canDeleteForEveryone ||
            (!!props.actions.onPin && !!props.message.messageId) ||
            (!!props.actions.onStartThread && !!props.message.messageId)
          }
        >
          <button
            type="button"
            class="connector-message-action"
            aria-label={t(msg("More actions"))}
            aria-expanded={menuOpen() ? "true" : "false"}
            onClick={() => {
              setPickerOpen(false)
              setMenuOpen(!menuOpen())
            }}
            ref={(element) => {
              moreButton = element
            }}
            data-testid="action-more"
          >
            <EllipsisVertical size={15} aria-hidden="true" />
          </button>
        </Show>

        <Show when={pickerOpen()}>
          <div
            class={[
              "connector-reaction-picker",
              { "is-expanded": fullPickerOpen() },
            ]}
            role="menu"
            tabindex={-1}
            aria-label={t(msg("Add a reaction"))}
            data-testid="reaction-picker"
            ref={(element) => {
              picker = element
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              event.preventDefault()
              close()
            }}
          >
            <Show when={fullPickerOpen()}>
              <label class="connector-reaction-search">
                <span class="sr-only">{t(msg("Search reactions"))}</span>
                <input
                  ref={(element) => {
                    searchInput = element
                  }}
                  value={reactionSearch()}
                  onInput={(event) =>
                    setReactionSearch(event.currentTarget.value)
                  }
                  placeholder={t(msg("Search reactions"))}
                  data-testid="reaction-search"
                />
              </label>
            </Show>
            <div class="connector-reaction-grid">
              <For
                each={
                  fullPickerOpen() ? reactionChoices() : quickReactionChoices()
                }
              >
                {(choice) => (
                  <button
                    type="button"
                    role="menuitem"
                    class="connector-reaction-choice"
                    aria-label={t(msg("React with {{emoji}}"), {
                      emoji: customChoice(choice.emoji)
                        ? choice.title || t(msg("GroupMe emoji"))
                        : choice.emoji,
                    })}
                    title={choice.title}
                    onClick={() => {
                      close()
                      props.actions.onReact(props.message, choice.emoji)
                    }}
                  >
                    <Show
                      when={customChoice(choice.emoji)}
                      fallback={
                        <Show
                          when={discordReactionImageUrl({
                            customEmojiId: choice.emoji,
                          })}
                          fallback={
                            <span aria-hidden="true">{choice.emoji}</span>
                          }
                        >
                          {(url) => (
                            <img
                              src={url()}
                              alt={choice.title}
                              class="inline-block h-4 w-4 object-contain"
                            />
                          )}
                        </Show>
                      }
                    >
                      <Show
                        when={groupMeReactionSprite({
                          customEmojiId: choice.emoji,
                        })}
                        fallback={
                          <span
                            aria-hidden="true"
                            class="max-w-full truncate text-xs"
                          >
                            {choice.title || t(msg("GroupMe emoji"))}
                          </span>
                        }
                      >
                        {(sprite) => (
                          <span
                            aria-hidden="true"
                            style={{
                              display: "inline-block",
                              width: "16px",
                              height: "16px",
                              "background-image": `url("${sprite().url}")`,
                              "background-size": "16px auto",
                              "background-position": `0 ${sprite().offset}px`,
                              "background-repeat": "no-repeat",
                            }}
                          />
                        )}
                      </Show>
                    </Show>
                  </button>
                )}
              </For>
            </div>
            <Show
              when={
                !fullPickerOpen() &&
                props.actions.reactionOptions().reactions.length > 0
              }
            >
              <button
                type="button"
                role="menuitem"
                class="connector-reaction-more"
                onClick={openFullPicker}
              >
                {t(msg("More"))}
              </button>
            </Show>
            <Show when={props.actions.reactionOptions().reactions.length === 0}>
              <span class="connector-reaction-empty">
                {t(msg("Reactions unavailable"))}
              </span>
            </Show>
            <Show
              when={
                fullPickerOpen() &&
                props.actions.reactionOptions().customAllowed &&
                props.actions.provider?.()?.trim().toLowerCase() === "telegram"
              }
            >
              <span class="connector-reaction-note">
                {t(
                  msg(
                    "Custom emoji are available in Telegram but are not supported here yet."
                  )
                )}
              </span>
            </Show>
          </div>
        </Show>

        <Show when={menuOpen() || props.contextPoint}>
          <Portal mount={getInteractiveOverlayRoot()}>
            <div
              class="connector-message-menu"
              role="menu"
              aria-label={t(msg("More actions"))}
              data-testid="message-menu"
              ref={(element) => {
                menu = element
              }}
              style={{
                position: "fixed",
                bottom: "auto",
                right: "auto",
                "z-index": 50,
              }}
              onFocusOut={(event) => {
                if (movingToSearch) return
                if (moreButton?.contains(event.relatedTarget as Node)) return
                if (!event.currentTarget.contains(event.relatedTarget as Node))
                  close()
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault()
                  event.stopPropagation()
                  const fromContext = !!props.contextPoint
                  close()
                  if (fromContext) props.restoreContextFocus()
                  else moreButton?.focus()
                } else if (
                  ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
                ) {
                  event.preventDefault()
                  const items = [
                    ...event.currentTarget.querySelectorAll<HTMLElement>(
                      '[role="menuitem"]'
                    ),
                  ]
                  const index = items.indexOf(
                    document.activeElement as HTMLElement
                  )
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? items.length - 1
                        : (index +
                            (event.key === "ArrowUp" ? -1 : 1) +
                            items.length) %
                          items.length
                  items[next]?.focus()
                }
              }}
            >
              {/* Telegram puts the reactions ABOVE the action list, as a
                  separate floating bar. It is the most-used thing in the menu,
                  and on a phone the top of the menu is nearest the bubble the
                  user just tapped. */}
              <Show when={props.contextPoint && allowed().canReact}>
                <div
                  class="connector-menu-reactions"
                  role="group"
                  aria-label={t(msg("Add a reaction"))}
                >
                  {/* Only the emoji scroll. "More" sits OUTSIDE this list so
                      it can never be scrolled out of view: eight 44px quick
                      reactions are wider than the menu on every phone, and as
                      the last child of the scroller "More" rendered past its
                      clipped edge — invisible and untappable (FB-132). */}
                  <div class="connector-menu-reactions-list">
                    <For each={quickReactionChoices()}>
                      {(choice) => (
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={t(msg("React with {{emoji}}"), {
                            emoji: choice.emoji,
                          })}
                          onClick={() => {
                            close()
                            triggerGestureHaptic("reaction-added")
                            props.actions.onReact(props.message, choice.emoji)
                          }}
                        >
                          {choice.emoji}
                        </button>
                      )}
                    </For>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    class="connector-menu-reactions-more"
                    aria-label={t(msg("More reactions"))}
                    onClick={openFullPicker}
                  >
                    {t(msg("More"))}
                  </button>
                </div>
              </Show>
              <Show when={props.contextPoint && allowed().canReply}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close()
                    triggerGestureHaptic("selection")
                    props.actions.onReply(props.message)
                  }}
                >
                  {props.actions.repliesInThread?.()
                    ? t(msg("Reply in thread"))
                    : t(msg("Reply"))}
                </button>
              </Show>
              <Show
                when={
                  props.contextPoint && connectorMessageHasText(props.message)
                }
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close()
                    triggerGestureHaptic("selection")
                    props.actions.onCopy(props.message)
                  }}
                  data-testid="action-copy"
                >
                  {t(msg("Copy"))}
                </button>
              </Show>
              <Show when={allowed().canEdit}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close()
                    props.actions.onEdit(props.message)
                  }}
                  data-testid="action-edit"
                >
                  {t(msg("Edit"))}
                </button>
              </Show>
              <Show when={props.actions.onPin && props.message.messageId}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close()
                    props.actions.onPin?.(props.message)
                  }}
                >
                  {t(msg("Pin message"))}
                </button>
              </Show>
              <Show
                when={props.actions.onStartThread && props.message.messageId}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close()
                    props.actions.onStartThread?.(props.message)
                  }}
                >
                  {t(msg("Create thread"))}
                </button>
              </Show>
              <Show when={allowed().canDeleteForEveryone}>
                <button
                  type="button"
                  role="menuitem"
                  class="is-destructive"
                  onClick={() => {
                    close()
                    props.actions.onDelete(props.message, true)
                  }}
                  data-testid="action-delete-everyone"
                >
                  {t(msg("Delete for everyone"))}
                </button>
              </Show>
              <Show when={allowed().canDelete}>
                <button
                  type="button"
                  role="menuitem"
                  class="is-destructive"
                  onClick={() => {
                    close()
                    props.actions.onDelete(props.message, false)
                  }}
                  data-testid="action-delete"
                >
                  {t(msg("Delete for me"))}
                </button>
              </Show>
            </div>
          </Portal>
        </Show>
      </div>
    </Show>
  )
}

/** One platform message row — the ConnectorTranscript-styled bubble. */
const PlatformMessageRow: Component<{
  item: ConnectorPlatformItem
  labelledPeer?: string
  platform: ConnectorPlatform
  compact: boolean
  parent: ConnectorMessage | undefined
  actions: MessageRowActions
  onJumpToParent: (messageID: string) => void
  scopeKey: string
  localDiscord?: LocalDiscordAttachmentContext
  refreshDiscordUrl?: (url: string) => Promise<string | null>
  /** What sent this message, when an agent or workflow did. */
  sentBy?: ConnectorSendOrigin
  /** The thread this message starts or belongs to, when it opens beside. */
  replyThread?: ConnectorReplyThread
  replyThreadUnseen?: boolean
  onOpenReplyThread?: (rootId: string) => void
  /** Inside a thread every row answers the same message: no quote. */
  hideQuote?: boolean
}> = (props) => {
  const t = useT()
  const item = () => props.item
  const hasGroupMeEmoji = () =>
    props.platform === "groupme" &&
    connectorMessageAttachments(item().message).some(
      (attachment) => attachment.type === "emoji"
    )
  const senderName = () => {
    const message = item().message
    const name = message.senderName || message.senderId
    return !message.isFromSelf &&
      props.labelledPeer &&
      message.senderId === props.labelledPeer
      ? name + " · AI agent"
      : name
  }
  const authorName = () =>
    item().message.isFromSelf ? t(msg("You")) : senderName()
  const showAuthor = () =>
    !item().continuation &&
    (props.compact
      ? !!authorName()
      : !!senderName() && !item().message.isFromSelf)
  const avatarUrl = useConnectorAvatar(() => item().message.senderAvatarUrl)
  const [lowResolutionAvatarUrl, setLowResolutionAvatarUrl] = createSignal<
    string | null
  >(null)
  const [contextPoint, setContextPoint] = createSignal<{
    x: number
    y: number
  }>()
  /**
   * Stable identity, because the cross-row arbiter compares against it. An
   * inline closure would be a different function every render and could never
   * match, so a row would close its own menu.
   */
  const closeContext = (): void => {
    setContextPoint(undefined)
    if (activeMenuDismiss === closeContext) activeMenuDismiss = null
  }
  /** The one finger this row is following; other pointers are ignored. */
  let activePointerId: number | null = null
  /** Brief pop on the bubble after a double-tap reaction, Telegram-style. */
  const [quickReacted, setQuickReacted] = createSignal(false)
  let row: HTMLDivElement | undefined = undefined
  let quickReactedTimer: number | undefined
  /** Latest touch release, including the second tap of a quick reaction. */
  let swallowClicksNear: { x: number; y: number } | null = null
  let clearClickShield: (() => void) | undefined

  /**
   * Swallows the compatibility click a touch emits after a quick reaction.
   *
   * Capture on the stable transcript: pill removal can move a DIFFERENT row's
   * image under the release coordinates before the browser hit-tests click.
   * Arm only for this release, and abandon on new input even at the same spot
   * (some browsers omit the compatibility click). Never intercept keyboard or
   * assistive activation, or anything outside this transcript.
   */
  const armClickShield = (): void => {
    clearClickShield?.()
    const transcript = row?.closest(".connector-chat-scroll")
    const near = swallowClicksNear
    if (!transcript || !near) return
    const ownerDocument = transcript.ownerDocument
    const until = Date.now() + QUICK_REACTION_CLICK_SHIELD_MS
    const clear = (): void => {
      window.clearTimeout(timer)
      transcript.removeEventListener("click", swallowCompatibilityClick, true)
      ownerDocument.removeEventListener("pointerdown", clear, true)
      ownerDocument.removeEventListener("keydown", clear, true)
      clearClickShield = undefined
    }
    const swallowCompatibilityClick = (event: Event): void => {
      if (Date.now() > until) {
        clear()
        return
      }
      if (
        !(event instanceof MouseEvent) ||
        event.detail === 0 ||
        Math.hypot(event.clientX - near.x, event.clientY - near.y) >
          CLICK_SHIELD_RADIUS_PX
      ) {
        return
      }
      clear()
      noteGesture(
        `click-swallowed target=${(event.target as Element)?.className ?? "?"}`
      )
      event.preventDefault()
      event.stopPropagation()
    }
    const timer = window.setTimeout(clear, QUICK_REACTION_CLICK_SHIELD_MS)
    transcript.addEventListener("click", swallowCompatibilityClick, true)
    ownerDocument.addEventListener("pointerdown", clear, true)
    ownerDocument.addEventListener("keydown", clear, true)
    clearClickShield = clear
  }

  /** Whether this message can be acted on at all (an in-flight send cannot). */
  const rowIsActionable = (): boolean => {
    const allowed = connectorMessageActions(
      item().message,
      props.actions.provider?.()
    )
    return allowed.canReply || allowed.canReact || allowed.canDelete
  }

  /**
   * A gesture on the bubble BACKGROUND, rather than on something inside it
   * that owns its own touch — a link, a photo, a reaction pill, the action
   * bar. Also declines while the user has a selection in this row, so
   * selecting text to copy is never interrupted by a menu.
   */
  const gestureTargetsBubble = (target: EventTarget | null): boolean => {
    if (!rowIsActionable()) return false
    if (connectorGestureTargetIsInteractive(target)) return false
    const selection = window.getSelection()
    if (selection?.toString() && row?.contains(selection.anchorNode)) {
      return false
    }
    return true
  }

  const openContextAt = (point: { x: number; y: number }): void => {
    if (!rowIsActionable()) return
    // One menu at a time across the transcript: a menu still open on another
    // row is acting on a message the reader has moved past, and both would
    // fight over focus.
    if (activeMenuDismiss && activeMenuDismiss !== closeContext) {
      activeMenuDismiss()
    }
    activeMenuDismiss = closeContext
    noteGesture("menu-open")
    setContextPoint(point)
    triggerGestureHaptic("menu-open")
  }

  const openContext = (event: MouseEvent | KeyboardEvent): void => {
    if (event instanceof MouseEvent && event.shiftKey) {
      taps.abort()
      return
    }
    if (!rowIsActionable()) return
    // Android fires `contextmenu` for the same hold the row's own timer has
    // already turned into a menu. That menu owns the press: swallow the
    // browser's event rather than re-placing the menu and buzzing again.
    if (
      event instanceof MouseEvent &&
      longPressOpenedAt !== null &&
      contextPoint() &&
      performance.now() - longPressOpenedAt < LONG_PRESS_CONTEXTMENU_GRACE_MS
    ) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    // A long press that the browser turned into `contextmenu` has already
    // decided; the deferred tap must not open a second menu behind it.
    taps.abort()
    if (!gestureTargetsBubble(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    const rect = row!.getBoundingClientRect()
    openContextAt(
      event instanceof MouseEvent && (event.clientX || event.clientY)
        ? { x: event.clientX, y: event.clientY }
        : { x: rect.left + 16, y: rect.top + 24 }
    )
  }

  /**
   * Double tap → the quick reaction, the way Telegram's does.
   *
   * Toggle semantics: a message this account has already reacted to has that
   * reaction TAKEN BACK, so the same gesture undoes itself. Otherwise 👍, or
   * the chat's first allowed reaction where an admin has restricted the set —
   * and nothing at all where reactions are switched off, because guessing an
   * emoji the provider forbids just produces an error toast.
   *
   * One call into `thread.react` per gesture: the reaction request, its
   * optimistic projection and its ordering fence are all the existing
   * reconciliation path (see connectorReactionReconciliation), untouched.
   */
  const quickReact = (): void => {
    const message = item().message
    if (
      !connectorMessageActions(message, props.actions.provider?.()).canReact
    ) {
      noteGesture(`quick-react refused canReact=false id=${message.messageId}`)
      return
    }
    // Armed for BOTH directions, before either branch. Removing a reaction
    // collapses the pill row synchronously under the finger, so everything
    // above shifts and the touch's own compatibility click lands on whatever
    // moved into that spot — a neighbouring reaction gets toggled on, or a
    // link in the bubble navigates. That is the same mechanism this shield
    // was added for in the add direction; arming it only there left the
    // remove direction wide open.
    armClickShield()
    const mine = connectorVisibleReactions(message.reactions).some(
      (reaction) => reaction.byMe
    )
    if (mine) {
      noteGesture("quick-react remove")
      props.actions.onReact(message, "")
      triggerGestureHaptic("reaction-removed")
      return
    }
    const allowed = props.actions.reactionOptions().reactions
    const emoji = connectorQuickReactionEmoji({
      allowed,
    })
    if (!emoji) {
      // The allow-list is empty while the reaction-options query is pending,
      // and after it errors. Returning here gave the user NOTHING — no
      // reaction, no menu, no message — because the first tap's deferred menu
      // was already cancelled by the second tap. Open the menu instead: it
      // surfaces the unavailable state honestly.
      noteGesture(`quick-react refused no-emoji allowed=${allowed.length}`)
      // The shield armed above STAYS armed. This branch opens a menu at the
      // tap point — under the finger — and the touch's own compatibility
      // click arrives tens of ms later, which is exactly the mechanism the
      // shield exists for. Disarming here put a fresh menu under an
      // unshielded click, and it is reachable on every thread open because
      // reaction options are empty while the query is pending.
      const fallback = swallowClicksNear ?? rowAnchorPoint()
      if (fallback) openContextAt(fallback)
      return
    }
    noteGesture(`quick-react add ${emoji}`)
    props.actions.onReact(message, emoji)
    triggerGestureHaptic("reaction-added")
    setQuickReacted(true)
    window.clearTimeout(quickReactedTimer)
    quickReactedTimer = window.setTimeout(() => setQuickReacted(false), 600)
  }

  /** Where to put a menu when there is no tap point to anchor it to. */
  const rowAnchorPoint = (): { x: number; y: number } | undefined => {
    const rect = row?.getBoundingClientRect()
    return rect ? { x: rect.left + 16, y: rect.top + 24 } : undefined
  }

  /** Keep the floating rail inside the transcript at the viewport edges. */
  const placeActionRail = (): void => {
    if (window.matchMedia("(hover: none)").matches) return
    const rail = row?.querySelector<HTMLElement>(".connector-message-actions")
    const scroller = row?.closest<HTMLElement>(".connector-chat-scroll")
    if (!rail || !scroller) return
    rail.classList.remove("is-above")
    const below = rail.getBoundingClientRect()
    const viewport = scroller.getBoundingClientRect()
    const belowOverflow = Math.max(0, below.bottom - viewport.bottom)
    const aboveTop =
      rail.parentElement!.getBoundingClientRect().top - below.height
    const aboveOverflow = Math.max(0, viewport.top - aboveTop)
    if (belowOverflow > 0 && aboveOverflow < belowOverflow)
      rail.classList.add("is-above")
  }

  /**
   * Touch only. A mouse keeps the hover action bar and the right-click menu it
   * has always had, so nothing about the desktop surface changes.
   */
  const recognizer = createConnectorTapRecognizer({
    onMenu: (point) => {
      releasePendingClaim()
      // Re-anchor rather than cancel. The menu is deferred by the double-tap
      // window, and in that gap the transcript can move — `scrollToBottom()`
      // runs on every inbound message while the reader is pinned, which is the
      // normal state of an active chat. Cancelling there made the primary
      // gesture do nothing at all, with no feedback and nothing to retry
      // against; following the row keeps the menu on the message the finger
      // actually touched.
      const nowTop = row?.getBoundingClientRect().top
      const shift =
        typeof nowTop === "number" && pendingAnchorTop !== null
          ? nowTop - pendingAnchorTop
          : 0
      openContextAt({ x: point.x, y: point.y + shift })
    },
    onQuickReaction: () => {
      releasePendingClaim()
      quickReact()
    },
  })

  /** The row's position when the tap landed, for the re-anchor above. */
  let pendingAnchorTop: number | null = null

  const releasePendingClaim = (): void => {
    // Deliberately does NOT clear `pendingAnchorTop`: `onMenu` releases the
    // claim first and reads the anchor immediately after, so clearing it here
    // nulled the value one line before it was read and the re-anchor silently
    // became a no-op — measured as a menu opening at exactly the stale tap
    // point while its row had moved 240px. The anchor is rewritten every time
    // a tap arms, and is only ever read for the tap it belongs to.
    if (activePendingTapAbort === abortTaps) activePendingTapAbort = null
  }

  const abortTaps = (reason = "unknown"): void => {
    if (recognizer.isPending()) noteGesture(`abort reason=${reason}`)
    recognizer.abort()
    releasePendingClaim()
  }

  /** The recognizer plus the single-pending-tap claim, as one handle. */
  const taps = {
    down: (point: ConnectorTapPoint) => recognizer.down(point),
    move: (point: ConnectorTapPoint) => {
      const pendingBefore = recognizer.isPending()
      recognizer.move(point)
      if (pendingBefore && !recognizer.isPending()) {
        noteGesture(
          `move-cancelled x=${Math.round(point.x)} y=${Math.round(point.y)}`
        )
        releasePendingClaim()
      }
    },
    up: (point: ConnectorTapPoint) => {
      const pendingBefore = recognizer.isPending()
      // The recognizer may synchronously react and move the layout below.
      swallowClicksNear = { x: point.x, y: point.y }
      recognizer.up(point)
      const pendingAfter = recognizer.isPending()
      noteGesture(
        `up at=${Math.round(point.at)} x=${Math.round(point.x)} y=${Math.round(point.y)} pendingBefore=${pendingBefore} pendingAfter=${pendingAfter}`
      )
      if (pendingAfter) {
        // Only one row may hold a deferred menu at a time.
        if (activePendingTapAbort && activePendingTapAbort !== abortTaps) {
          activePendingTapAbort()
        }
        activePendingTapAbort = abortTaps
        pendingAnchorTop = row?.getBoundingClientRect().top ?? null
      } else {
        releasePendingClaim()
      }
    },
    abort: abortTaps,
    isPending: () => recognizer.isPending(),
  }

  /**
   * Swipe left to reply, the way Telegram does. Touch only, and only sugar:
   * Reply stays in the tap menu for anyone who cannot or does not swipe.
   *
   * The offset is written straight to the row rather than through a signal —
   * this runs on every pointermove, and a reactive write per frame would put
   * the whole row's computations on the gesture's critical path.
   */
  let swipeCaptured = false
  let swipeSettleTimer: number | undefined
  let clearSwipeClickGuard: (() => void) | undefined
  const SWIPE_SETTLE_MS = 200

  const clearSwipeStyle = (): void => {
    row?.classList.remove("is-swiping", "is-swipe-armed", "is-swipe-settling")
    row?.style.removeProperty("--app-connector-swipe-x")
    row?.style.removeProperty("--app-connector-swipe-progress")
  }

  const swipe = createConnectorSwipeRecognizer({
    onProgress: (offset, armed) => {
      if (!row) return
      window.clearTimeout(swipeSettleTimer)
      row.classList.remove("is-swipe-settling")
      row.classList.add("is-swiping")
      row.classList.toggle("is-swipe-armed", armed)
      row.style.setProperty("--app-connector-swipe-x", `${-offset}px`)
      row.style.setProperty(
        "--app-connector-swipe-progress",
        String(Math.min(offset / CONNECTOR_SWIPE_COMMIT_PX, 1))
      )
    },
    onArmedChange: (armed) => {
      if (armed) triggerGestureHaptic("selection")
    },
    onCommit: () => {
      noteGesture("swipe-reply")
      props.actions.onReply(item().message)
    },
    onEnd: () => {
      if (!row) return
      row.classList.remove("is-swiping", "is-swipe-armed")
      row.classList.add("is-swipe-settling")
      row.style.setProperty("--app-connector-swipe-x", "0px")
      row.style.setProperty("--app-connector-swipe-progress", "0")
      window.clearTimeout(swipeSettleTimer)
      swipeSettleTimer = window.setTimeout(clearSwipeStyle, SWIPE_SETTLE_MS)
    },
  })

  /**
   * Whether a press here may become a swipe. Wider than the tap rule on
   * purpose — Telegram lets a photo or a reaction pill be the handle — but it
   * stays out of anything that scrolls sideways itself (a wide code block),
   * text fields, and a row the user is selecting text in.
   */
  const swipeTargetsRow = (target: EventTarget | null): boolean => {
    if (
      !connectorMessageActions(item().message, props.actions.provider?.())
        .canReply
    )
      return false
    if (!(target instanceof Element)) return false
    if (
      target.closest(
        "input, textarea, select, [contenteditable='true'], [data-connector-gesture-ignore]"
      )
    ) {
      return false
    }
    const selection = window.getSelection()
    if (selection?.toString() && row?.contains(selection.anchorNode)) {
      return false
    }
    for (
      let element: Element | null = target;
      element && element !== row;
      element = element.parentElement
    ) {
      if (element.scrollWidth <= element.clientWidth + 1) continue
      const overflowX = getComputedStyle(element).overflowX
      if (overflowX === "auto" || overflowX === "scroll") return false
    }
    return true
  }

  /**
   * A finished swipe must not also activate whatever it started on. Browsers
   * normally drop the click once a touch has travelled, but the row follows
   * the finger, so the release can still land on the pill or photo it began
   * on. One click, this row only, briefly.
   */
  const armSwipeClickGuard = (): void => {
    clearSwipeClickGuard?.()
    const target = row
    if (!target) return
    const swallow = (event: Event): void => {
      clear()
      event.preventDefault()
      event.stopPropagation()
    }
    const clear = (): void => {
      window.clearTimeout(timer)
      target.removeEventListener("click", swallow, true)
      clearSwipeClickGuard = undefined
    }
    const timer = window.setTimeout(clear, 400)
    target.addEventListener("click", swallow, true)
    clearSwipeClickGuard = clear
  }

  /** Whether the tap recognizer saw this press go down. */
  let tapTracked = false

  /**
   * Press and hold → the menu, opened while the finger is still down.
   *
   * The row times the hold itself rather than waiting for `contextmenu`,
   * which WebKit on iPhone never fires for touch: there a hold did nothing
   * until release, and on text the touch was lost to native selection. The
   * timer is armed only for a press the tap recognizer accepted, and any
   * movement past the tap slop (a scroll, a swipe) or a cancel disarms it.
   */
  let longPressTimer: number | undefined
  let longPressStart: { x: number; y: number } | null = null
  /** When the current hold opened the menu; null when no hold has. */
  let longPressOpenedAt: number | null = null
  let clearLongPressClickGuard: (() => void) | undefined

  const cancelLongPress = (): void => {
    window.clearTimeout(longPressTimer)
    longPressTimer = undefined
    longPressStart = null
  }

  const armLongPress = (point: { x: number; y: number }): void => {
    cancelLongPress()
    longPressOpenedAt = null
    longPressStart = { x: point.x, y: point.y }
    longPressTimer = window.setTimeout(() => {
      longPressTimer = undefined
      const at = longPressStart
      longPressStart = null
      if (!at || activePointerId === null || contextPoint()) return
      // The hold has decided: the release must not also count as a tap, and
      // the row must not start following the finger as a swipe.
      taps.abort("long-press")
      swipe.abort()
      noteGesture("long-press")
      longPressOpenedAt = performance.now()
      openContextAt(at)
    }, CONNECTOR_LONG_PRESS_MS)
  }

  /**
   * The menu opens under the finger, so the release can be followed by
   * compatibility mouse events on whatever is now beneath it: a mousedown
   * that moves focus out of the just-opened menu (which closes it) and a
   * click on a menu item. Swallow both, near the release point and briefly;
   * the menu is outside the transcript, so this listens on the document.
   */
  const armLongPressClickGuard = (near: { x: number; y: number }): void => {
    clearLongPressClickGuard?.()
    const ownerDocument = row?.ownerDocument
    if (!ownerDocument) return
    const swallow = (event: MouseEvent): void => {
      if (
        event.detail === 0 ||
        Math.hypot(event.clientX - near.x, event.clientY - near.y) >
          CLICK_SHIELD_RADIUS_PX
      ) {
        return
      }
      clear()
      event.preventDefault()
      event.stopPropagation()
    }
    const blockFocusSteal = (event: MouseEvent): void => {
      if (
        Math.hypot(event.clientX - near.x, event.clientY - near.y) <=
        CLICK_SHIELD_RADIUS_PX
      ) {
        event.preventDefault()
      }
    }
    const clear = (): void => {
      window.clearTimeout(timer)
      ownerDocument.removeEventListener("mousedown", blockFocusSteal, true)
      ownerDocument.removeEventListener("click", swallow, true)
      ownerDocument.removeEventListener("pointerdown", clear, true)
      clearLongPressClickGuard = undefined
    }
    const timer = window.setTimeout(clear, QUICK_REACTION_CLICK_SHIELD_MS)
    ownerDocument.addEventListener("mousedown", blockFocusSteal, true)
    ownerDocument.addEventListener("click", swallow, true)
    ownerDocument.addEventListener("pointerdown", clear, true)
    clearLongPressClickGuard = clear
  }

  const isTouchGesture = (event: PointerEvent): boolean =>
    event.pointerType === "touch" || event.pointerType === "pen"

  /**
   * The event's own timestamp drives the double-tap window, so the decision
   * uses when the FINGER landed rather than when the main thread got round to
   * the handler — a busy transcript must not turn a double tap into two taps.
   */
  const gesturePoint = (event: PointerEvent) => ({
    x: event.clientX,
    y: event.clientY,
    at: event.timeStamp || performance.now(),
  })

  onCleanup(() => {
    cancelLongPress()
    clearLongPressClickGuard?.()
    taps.abort()
    swipe.abort()
    window.clearTimeout(swipeSettleTimer)
    clearSwipeClickGuard?.()
    window.clearTimeout(quickReactedTimer)
    clearClickShield?.()
    // A disposed row must not keep the transcript-wide claims, or the next
    // tap anywhere would be arbitrated against a component that is gone.
    if (activeMenuDismiss === closeContext) activeMenuDismiss = null
    activePointerId = null
  })
  // Keep attachment groups and their visibility observers live through transcript reconciliation.
  const renderAttachments = () => (
    <For
      each={groupConnectorAttachments(
        connectorMessageAttachments(item().message).filter(
          (attachment) =>
            props.platform !== "groupme" || attachment.type !== "emoji"
        )
      )}
      keyed={(group) =>
        `${group.kind}-${group.start}-${group.kind === "images" && group.attachments.length > 1 ? "collage" : "single"}`
      }
    >
      {(group) => {
        const current = group()
        if (current.kind === "other") {
          const attachment = () => {
            const value = group()
            return value.kind === "other"
              ? value.attachment
              : current.attachment
          }
          return (
            <Show
              when={
                props.platform === "groupme" &&
                ["poll", "event", "album", "unsupported"].includes(
                  attachment().type
                )
              }
              fallback={
                <ConnectorAttachmentView
                  attachment={attachment()}
                  localDiscord={props.localDiscord}
                  refreshDiscordUrl={props.refreshDiscordUrl}
                />
              }
            >
              <GroupMeRichContent
                attachment={attachment()}
                onOpen={props.actions.onOpenGroupMe}
              />
            </Show>
          )
        }
        const images = () => {
          const value = group()
          return value.kind === "images"
            ? value.attachments
            : current.attachments
        }
        return current.attachments.length === 1 ? (
          <ConnectorAttachmentView
            attachment={images()[0]}
            localDiscord={props.localDiscord}
            refreshDiscordUrl={props.refreshDiscordUrl}
          />
        ) : (
          <ConnectorImageCollage
            images={images()}
            messageId={`${item().message.id}-${current.start}`}
            localDiscord={props.localDiscord}
            refreshDiscordUrl={props.refreshDiscordUrl}
          />
        )
      }}
    </For>
  )
  return (
    <div
      class={[
        "connector-message",
        {
          "is-own": item().message.isFromSelf,
          "is-continuation": item().continuation,
          "is-run-end": item().endOfRun,
          "is-unattributed": !senderName() && !item().message.isFromSelf,
          "is-quick-reacted": quickReacted(),
        },
      ]}
      ref={(element) => {
        row = element
      }}
      tabindex="0"
      onContextMenu={openContext}
      onPointerEnter={placeActionRail}
      onFocusIn={placeActionRail}
      onPointerDown={(event) => {
        if (!isTouchGesture(event)) return
        // A second finger is not the second tap of a double tap. Without this
        // the machine takes down/down/up/up from a two-finger touch and fires
        // the quick reaction on the second release.
        if (activePointerId !== null && event.pointerId !== activePointerId) {
          return
        }
        // A tap while this row's menu is open must DISMISS it. The same
        // pointerdown already reaches the menu's own dismiss handler, so
        // starting a fresh tap here reopened the menu a moment later and made
        // the user's natural second tap send a reaction.
        if (contextPoint()) {
          taps.abort("menu-open")
          return
        }
        const canSwipe = swipeTargetsRow(event.target)
        tapTracked = gestureTargetsBubble(event.target)
        if (!tapTracked) {
          noteGesture(
            `down rejected target=${(event.target as Element)?.className ?? "?"}`
          )
          taps.abort("target")
          if (!canSwipe) return
        }
        activePointerId = event.pointerId
        swipeCaptured = false
        if (canSwipe) swipe.down(gesturePoint(event))
        if (!tapTracked) return
        noteGesture(`down accepted pending=${taps.isPending()}`)
        taps.down(gesturePoint(event))
        armLongPress({ x: event.clientX, y: event.clientY })
      }}
      onPointerMove={(event) => {
        if (!isTouchGesture(event)) return
        // Strict: no active finger, or a different one, means this event is
        // not part of the gesture being followed.
        if (activePointerId === null || event.pointerId !== activePointerId) {
          return
        }
        if (
          longPressStart &&
          Math.hypot(
            event.clientX - longPressStart.x,
            event.clientY - longPressStart.y
          ) > CONNECTOR_TAP_SLOP_PX
        ) {
          cancelLongPress()
        }
        if (tapTracked) taps.move(gesturePoint(event))
        if (!swipe.move(gesturePoint(event)) || swipeCaptured) return
        // The swipe owns this touch now: keep receiving it even when the
        // finger leaves the row, and make sure no tap is still waiting.
        swipeCaptured = true
        noteGesture("swipe-locked")
        taps.abort("swipe")
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // The pointer is already gone; the pointerup/cancel below ends it.
        }
      }}
      onPointerUp={(event) => {
        if (!isTouchGesture(event)) return
        // Must be `=== null`, not `!== null`: clearing the id on the FIRST
        // release would otherwise let a second finger's release through, and
        // it would be classified as the second tap of a double tap — the very
        // thing the pointer id is here to prevent.
        if (activePointerId === null || event.pointerId !== activePointerId) {
          return
        }
        activePointerId = null
        cancelLongPress()
        if (longPressOpenedAt !== null) {
          // The hold already opened the menu; this release ends it, nothing
          // more. Not a tap, not a swipe, and not a click on the menu.
          swipe.abort()
          armLongPressClickGuard({ x: event.clientX, y: event.clientY })
          return
        }
        if (swipe.isSwiping()) {
          swipe.up()
          armSwipeClickGuard()
          return
        }
        swipe.abort()
        if (tapTracked) taps.up(gesturePoint(event))
      }}
      onPointerCancel={(event) => {
        // Guarded like the other three. A second finger that pointerdown
        // deliberately rejected still delivers its own pointercancel as soon
        // as the compositor claims the touch for panning, and an unguarded
        // handler let that kill the PRIMARY finger's gesture — the menu never
        // opened and nothing said why.
        if (!isTouchGesture(event)) return
        if (activePointerId === null || event.pointerId !== activePointerId) {
          return
        }
        activePointerId = null
        cancelLongPress()
        swipe.abort()
        taps.abort("pointercancel")
      }}
      onKeyDown={(event) => {
        if (
          event.key === "ContextMenu" ||
          (event.shiftKey && event.key === "F10")
        )
          openContext(event)
      }}
      data-message-id={item().message.messageId}
    >
      <Show when={showAuthor()}>
        <div
          class="connector-avatar"
          data-accent={speakerAccent(authorName())}
          aria-hidden="true"
        >
          <Show
            when={avatarUrl() && avatarUrl() !== lowResolutionAvatarUrl()}
            fallback={speakerInitials(authorName())}
          >
            <img
              class="connector-avatar-photo"
              src={avatarUrl() ?? undefined}
              alt=""
              loading="lazy"
              draggable={false}
              onLoad={(event) => {
                if (
                  item().message.senderAvatarUrl?.includes(
                    "/connectors/telegram/avatars/"
                  ) &&
                  (event.currentTarget.naturalWidth < 128 ||
                    event.currentTarget.naturalHeight < 128)
                )
                  setLowResolutionAvatarUrl(event.currentTarget.src)
              }}
              onError={(event) =>
                setLowResolutionAvatarUrl(event.currentTarget.src)
              }
            />
          </Show>
        </div>
      </Show>
      <div class="connector-bubble-column">
        <Show when={showAuthor()}>
          <div class="connector-author-line">
            <span
              class="connector-speaker"
              data-accent={speakerAccent(authorName())}
            >
              {authorName()}
            </span>
            <Show when={props.compact}>
              <time class="connector-time" datetime={item().message.sentAt}>
                {connectorTimeLabel(item().sentAt)}
              </time>
            </Show>
          </div>
        </Show>
        <Show when={item().message.replyToMessageId && !props.hideQuote}>
          <ReplyQuote
            parent={props.parent}
            onJump={() => props.onJumpToParent(item().message.replyToMessageId)}
          />
        </Show>
        {/* Inline emoji metadata stays with its text or readable fallback. */}
        <Show
          when={connectorMessageHasText(item().message) || hasGroupMeEmoji()}
        >
          <div class="connector-bubble">
            <span class="sr-only">
              {item().message.isFromSelf ? t(msg("You")) : senderName()}
              {": "}
            </span>
            <Show
              when={hasGroupMeEmoji()}
              fallback={
                <MarkdownRenderer>
                  {normalizePlatformMarkup(
                    item().message.text,
                    props.platform,
                    item().message.mentionNames
                  )}
                </MarkdownRenderer>
              }
            >
              <GroupMeMessageText
                text={item().message.text}
                attachments={connectorMessageAttachments(item().message)}
                identity={`${props.scopeKey}\u0000${item().message.id}\u0000${item().message.messageId}`}
              />
            </Show>
            <Show when={connectorMessageWasEdited(item().message)}>
              <span class="connector-edited" data-testid="edited-marker">
                {t(msg("edited"))}
              </span>
            </Show>
            <span class="connector-hover-time" aria-hidden="true">
              {connectorTimeLabel(item().sentAt)}
            </span>
            {/* Telegram keeps reactions inside the bubble they belong to. */}
            <ReactionPills
              message={item().message}
              platform={props.platform}
              reactionOptions={props.actions.reactionOptions}
              onReact={(emoji) => props.actions.onReact(item().message, emoji)}
            />
          </div>
        </Show>
        {renderAttachments()}
        {/* No bubble to hold them: an attachment-only message keeps its
            reactions underneath. */}
        <Show
          when={!connectorMessageHasText(item().message) && !hasGroupMeEmoji()}
        >
          <ReactionPills
            message={item().message}
            platform={props.platform}
            reactionOptions={props.actions.reactionOptions}
            onReact={(emoji) => props.actions.onReact(item().message, emoji)}
          />
        </Show>
        <Show when={item().endOfRun && (!props.compact || !authorName())}>
          <time
            class={["connector-time", { "is-own": item().message.isFromSelf }]}
            datetime={item().message.sentAt}
          >
            {connectorTimeLabel(item().sentAt)}
          </time>
        </Show>
        <Show when={props.sentBy}>
          {(origin) => <ConnectorSentBy origin={origin()} />}
        </Show>
        <Show when={props.replyThread}>
          {(thread) => (
            <ReplyThreadLink
              thread={thread()}
              unseen={!!props.replyThreadUnseen}
              onOpen={() => props.onOpenReplyThread?.(thread().rootId)}
            />
          )}
        </Show>
        {/* Inside the bubble column so the bar opens directly below the
            message (and its attachments), aligned with its bubble. */}
        <MessageActions
          message={item().message}
          actions={props.actions}
          contextPoint={contextPoint()}
          onCloseContext={closeContext}
          restoreContextFocus={() => row?.focus()}
        />
      </div>
      <span class="connector-swipe-reply" aria-hidden="true">
        <Reply size={18} />
      </span>
    </div>
  )
}

const isLocalSurface = (sessionID: string) =>
  !!window.dittoDesktop?.channels && isLocalSessionID(sessionID)

// A local chat on this Mac and a cloud connector chat use different message
// transports, and the body picks its transport during setup. Remount it when a
// reused surface moves between the two kinds of session.
//
// Where replies live in threads (Slack), an open thread is a second body over
// the same message cache: beside the conversation when there is room, over it
// when there is not.
const ConnectorChatSurface: Component<ConnectorChatSurfaceProps> = (props) => {
  const [openThread, setOpenThread] = createSignal<{
    sessionID: string
    rootId: string
  } | null>(null)
  const openRootId = () => {
    const open = openThread()
    return open && open.sessionID === props.session.id && !props.privateMode
      ? open.rootId
      : undefined
  }
  const openReplyThread = (rootId: string) =>
    setOpenThread({ sessionID: props.session.id, rootId })
  let layout: HTMLDivElement | undefined
  const closeReplyThread = () => {
    const rootId = openRootId()
    setOpenThread(null)
    flush()
    // Back to the message the reader came from, for keyboard users.
    if (rootId)
      layout
        ?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(rootId)}"]`
        )
        ?.focus({ preventScroll: true })
  }
  return (
    <div
      ref={(element) => {
        layout = element
      }}
      class={["connector-threads", { "has-open-thread": !!openRootId() }]}
    >
      <Show
        when={isLocalSurface(props.session.id)}
        fallback={
          <ConnectorChatSurfaceBody
            {...props}
            openThreadRootId={openRootId()}
            onOpenReplyThread={openReplyThread}
          />
        }
      >
        <ConnectorChatSurfaceBody {...props} />
      </Show>
      <Show when={openRootId()} keyed>
        {(rootId) => (
          <ConnectorChatSurfaceBody
            session={props.session}
            titleQualifier={props.titleQualifier}
            externalDestinationToggle
            threadRootId={rootId}
            onCloseReplyThread={closeReplyThread}
          />
        )}
      </Show>
    </div>
  )
}

interface ConnectorChatBodyProps extends ConnectorChatSurfaceProps {
  /** Shows only this thread, and sends into it. */
  threadRootId?: string
  onCloseReplyThread?: () => void
  /** The thread open beside this conversation. */
  openThreadRootId?: string
  onOpenReplyThread?: (rootId: string) => void
}

const ConnectorChatSurfaceBody: Component<ConnectorChatBodyProps> = (props) => {
  const local = () => isLocalSurface(props.session.id)
  const t = useT()
  const { user, accountScopedStateVersion } = useAuth()
  /** Where THIS account's place in THIS thread is remembered. */
  const readerKey = () =>
    connectorReaderKey({
      accountVersion: accountScopedStateVersion(),
      uid: user()?.uid ?? "",
      sessionID: composerOwnerID(),
    })
  const platform = () =>
    connectorPlatformForProvider(props.session.metadata?.provider)
  /** Replies open in a thread instead of sitting in the conversation. */
  const foldsReplies = () =>
    !local() && connectorUsesReplyThreads(props.session.metadata?.provider)
  // An open thread has its own draft and reading place, apart from the
  // conversation beside it.
  const composerOwnerID = () =>
    props.threadRootId
      ? `connector-thread:${JSON.stringify([props.session.id, props.threadRootId])}`
      : props.session.id
  const compactConversation = () => {
    const metadata = props.session.metadata
    const kind = (
      metadata?.connectorThreadKind?.trim() ||
      metadata?.threadKind?.trim() ||
      ""
    ).toLowerCase()
    // Only declared multi-person kinds use channel rows (including Discord
    // threads and announcement channels). DMs and unknown kinds keep bubbles.
    return [
      "group",
      "supergroup",
      "channel",
      "group-dm",
      "thread",
      "announcement",
    ].includes(kind)
  }
  const chatLabel = () =>
    withConnectorTitleQualifier(
      props.session.metadata?.chat || props.session.title,
      props.titleQualifier
    )
  const providerLabel = () =>
    props.session.metadata?.connector || PLATFORM_LABEL[platform()]
  const [recoveryOpen, setRecoveryOpen] = createSignal(false)
  let recoveryTrigger: HTMLButtonElement | undefined
  const closeRecovery = () => {
    setRecoveryOpen(false)
    restoreFocusAfterModalClose(recoveryTrigger)
  }

  const { hasAudioInput } = useAudioInputAvailability()
  // "Camera" must open a camera on a laptop too, not a file dialog.
  const camera = useComposerCamera((file) => attachFiles([file]))

  // Composer draft, declared ahead of the hooks and the stream because the
  // failed-send restores below and the live `@ditto` prefix detection both
  // feed off it.
  //
  // `setDraft` is a WRAPPER over the signal setter: every mutation is mirrored
  // into the canonical Ditto draft store (`useComposerDraft`), keyed by this
  // connector session, so unsent text survives a reload, a remount, a
  // navigation or a service-worker activation. It used to be a bare signal,
  // which meant every one of those threw the text away.
  const [draft, setDraftSignal] = createSignal("")
  /**
   * Monotonic revision of what the USER has composed here.
   *
   * Advanced only from user-event handlers -- typing, attaching, removing,
   * choosing or dismissing a reply target, completing a mention. Deliberately
   * NOT from `setDraft` or from an effect over derived state: the surface
   * calls those during a send's own cleanup and during hydration, and a send
   * that advances the revision itself can never own its own completion (which
   * is exactly how this broke the confirmed-send tests twice).
   *
   * Value equality is not ownership. A durable send identity is invalidated
   * by user edits, so "send ok, then retype ok while it is in flight" cannot
   * clear the second `ok`. The revision also fences asynchronous attachment
   * reads: the composer must still own the intent when hashing finishes.
   */
  const [composerRevision, setComposerRevision] = createSignal(0)
  const bumpComposerRevision = (invalidateIntent = true): void => {
    setComposerRevision((current) => current + 1)
    if (invalidateIntent) setSendIntent(undefined)
    flush()
  }
  const setDraft = (next: string | ((current: string) => string)): void => {
    const value = typeof next === "function" ? next(draft()) : next
    setDraftSignal(value)
    persistDraft(value)
  }
  // Files staged for the next send: pasted, picked, dropped, or recorded.
  const [files, setFiles] = createSignal<File[]>([])
  const fileDigests = new WeakMap<File, Promise<string>>()
  const completedFileDigests = new WeakMap<File, string>()
  const [fileIdentityRevision, setFileIdentityRevision] = createSignal(0)
  const digestFile = (file: File): Promise<string> => {
    const cached = fileDigests.get(file)
    if (cached) return cached
    const pending = new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(file)
    })
      .then((bytes) => crypto.subtle.digest("SHA-256", bytes))
      .then((digest) => {
        const hash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0")
        ).join("")
        completedFileDigests.set(file, hash)
        return hash
      })
      .catch((error) => {
        fileDigests.delete(file)
        throw error
      })
    fileDigests.set(file, pending)
    return pending
  }
  const fileMatchesRef = (file: File, ref: DraftAttachmentRef) =>
    file.name === ref.name &&
    file.size === ref.size &&
    file.type === ref.type &&
    (!ref.sha256 || completedFileDigests.get(file) === ref.sha256)
  // The voice recorder replaces the composer row while it is open, the same
  // way it does in the main composer.
  const [recording, setRecording] = createSignal(false)
  createEffect(
    () => props.privateMode,
    (privateMode) => {
      // Hiding the provider composer must also release the microphone: its
      // recorder stops media tracks when this signal unmounts it.
      if (privateMode) setRecording(false)
    }
  )
  // Edit and reply have separate submission paths. The original send's reply
  // context stays intact underneath the editor and returns on cancel or save.
  const [replyTo, setReplyTo] = createSignal<ConnectorMessage | null>(null)
  /** What the next message answers: the open thread, or the chosen message. */
  const replyTargetId = (): string =>
    props.threadRootId ?? replyTo()?.messageId ?? ""
  const [editing, setEditing] = createSignal<ConnectorMessage | null>(null)
  // Editing has its own text. The original composer remains intact underneath,
  // including live File objects and any original send still awaiting receipt.
  const [editText, setEditText] = createSignal("")
  const [editIntent, setEditIntent] = createSignal<DraftMeta["connectorSend"]>()
  const [savingEdit, setSavingEdit] = createSignal(false)
  let editFlight: object | null = null
  let disposed = false
  onCleanup(() => {
    disposed = true
    editFlight = null
  })
  // @mentions inserted from the picker. Kept as inserted, then filtered at
  // send time against what is still in the text.
  const [mentions, setMentions] = createSignal<ConnectorMention[]>([])
  const [mentionCaret, setMentionCaret] = createSignal(0)
  const [mentionHighlight, setMentionHighlight] = createSignal(0)
  // The picker only fetches the roster once the user shows intent by typing
  // "@" — see useConnectorParticipants for why that matters.
  const [mentionsRequested, setMentionsRequested] = createSignal(false)
  // The thread we last told the platform the user is typing in, and when.
  //
  // Remembering the SESSION (not just the time) is what makes stopping
  // correct: by the time a thread switch is observable the component may
  // already be looking at — or be replaced by — another thread, and a cancel
  // sent to the wrong one leaves the first person watching a "typing…" that
  // will never turn into a message.
  let typingSessionID = ""
  let typingPingedAt = 0
  const [sendIntent, setSendIntent] = createSignal<DraftMeta["connectorSend"]>()
  const [retryIntent, setRetryIntent] =
    createSignal<DraftMeta["connectorRetry"]>()
  const [preparingSend, setPreparingSend] = createSignal(false)
  const [failedSendActionId, setFailedSendActionId] = createSignal<string>()
  // Why the send behind the recovery banner failed, keyed by its actionId so a
  // later send's banner never shows an earlier failure (DITTO-1228).
  const [failedSendReason, setFailedSendReason] = createSignal<{
    actionId: string
    expected?: string
    ref?: string
  }>()
  // Use the same persisted payload identity as submit. A retry banner must
  // never submit an edit or a draft changed since the failed operation.
  const recoveryActionId = (
    failedActionId = failedSendActionId()
  ): string | undefined => {
    if (editing() || !failedActionId) return undefined
    const intent = sendIntent() ?? retryIntent()
    const attached = files()
    fileIdentityRevision()
    if (
      pendingReattach().length ||
      attached.some((file) => !completedFileDigests.has(file))
    )
      return undefined
    const text = draft().trim()
    const payload = JSON.stringify([
      text,
      replyTargetId(),
      activeConnectorMentions(text, mentions()),
      attached.map((file) => [
        file.name,
        file.type,
        file.size,
        completedFileDigests.get(file),
      ]),
    ])
    return intent &&
      intent.actionId === failedActionId &&
      intent.payload === payload
      ? intent.actionId
      : undefined
  }

  const [discordPermissionError, setDiscordPermissionError] =
    createSignal(false)
  /**
   * Attachments a restored draft mentions but could not bring back, so the
   * composer can say so instead of silently dropping them.
   */
  const [restoredAttachments, setRestoredAttachments] = createSignal<
    DraftAttachmentRef[]
  >([])
  /**
   * The re-attach banner must name only what is STILL missing.
   *
   * A ref whose file is staged in the tray needs no re-attach — and during
   * ordinary composing that is every ref: the draft store mirrors the live
   * composer, so a save echoes back the attachment the user just staged, the
   * hydration identity changes (every save stamps a new updatedAt), and the
   * restore effect re-applied it as if it were a recovered draft. That was
   * the live report of 2026-09-15: "Your unsent message was restored. Re-attach:
   * pasted-….png" over a file sitting in the tray, riding through the pending
   * send, on a message that delivered fine. Derived at render, so re-attaching
   * a file after a real reload also dismisses its line without another effect.
   */
  const pendingReattach = createMemo(() => {
    fileIdentityRevision()
    const staged = files()
    return restoredAttachments().filter(
      (ref) => !staged.some((file) => fileMatchesRef(file, ref))
    )
  })
  let fieldRef: HTMLTextAreaElement | undefined
  const setFieldRef = (element: HTMLTextAreaElement): void => {
    fieldRef = element
  }

  // ------------------------------------------------------- durable draft
  //
  // Connected-chat composers use the SAME storage as the Ditto composer —
  // `/api/v5/agents/{id}/draft` behind `useComposerDraft` — keyed by this
  // connector session id, with the connection's own workspace resolved
  // server-side (`kgID: null`). Nothing here is a second draft system.
  const localGoogleMessagesDraftOwner = (): string | null => {
    if (
      !local() ||
      props.session.metadata?.provider?.toLowerCase() !== "googlemessages"
    )
      return null
    const sel = localSelection()
    const selectedConversation =
      sel?.service === "googlemessages" &&
      sel.conversation &&
      localSessionID(
        sel.service,
        sel.conversation.id,
        sel.conversation.accountId
      ) === props.session.id
        ? sel.conversation
        : undefined
    const acct =
      resolveConversationAccountId("googlemessages", selectedConversation) ||
      "default"
    return `local:googlemessages:${acct}`
  }
  const activeDraftUid = (): string | undefined =>
    user()?.uid ?? localGoogleMessagesDraftOwner() ?? undefined
  const composerDraft = useComposerDraft({
    agentID: composerOwnerID,
    // A local provider chat has no cloud thread to own its unsent draft, and
    // neither has a Slack thread inside a conversation.
    localOnly: local() || !!untrack(() => props.threadRootId),
    // Local Google Messages works without a Ditto sign-in; keep its unsent
    // draft strictly local and scoped to the paired local Google Messages id.
    anonymousOwnerID: localGoogleMessagesDraftOwner,
    // A connector session belongs to its connection's graph, not to whatever
    // graph the app has active, so let the server derive it from the thread.
    kgID: () => null,
  })
  const editorDraft = useComposerDraft({
    agentID: () => `connector-edit:${composerOwnerID()}`,
    kgID: () => null,
    localOnly: true,
  })
  const persistEditText = (text: string): void => {
    const target = editing()
    if (target)
      editorDraft.save(text, {
        composerMode: "thread",
        editingMessageId: target.messageId,
        ...(target.isFromSelf
          ? {
              editingMessage: {
                id: target.id,
                messageId: target.messageId,
                isFromSelf: true as const,
                sentAt: target.sentAt,
                senderId: target.senderId,
                senderName: target.senderName,
                editedAt: target.editedAt ?? "",
              },
            }
          : {}),
        ...(editIntent() ? { connectorSend: editIntent() } : {}),
      })
  }
  /** Identity of the draft last applied, so each is restored at most once. */
  let lastAppliedDraft: string | null = null
  // Completion owns the captured draft, even if this surface now shows another
  // thread. User edits invalidate its durable action ID rather than relying on
  // text equality or a revision belonging to whichever chat is visible now.
  type SentThreadDraft = {
    sessionID: string
    actionId: string
    text: string
    files: readonly File[]
    replyToMessageId: string
    mentions: readonly ConnectorMention[]
  }
  const sentDrafts = new Map<
    string,
    {
      scope: DraftScope
      actionId: string
      principal: ReturnType<typeof user>
      sent: SentThreadDraft
      /** The reply target, so a failed send can bring its chip back. */
      replyTo: ConnectorMessage | null
      /** The provider call failed; the send is no longer in flight. */
      failed?: boolean
    }
  >()
  /**
   * The composer was emptied by a send that has not been confirmed yet and the
   * user has not typed since. Its stored record still holds the in-flight
   * text, and neither persistence nor hydration may touch it.
   */
  const composerClearedForSend = (): boolean => {
    const intent = sendIntent()
    return (
      !!intent &&
      draft() === "" &&
      sentDrafts.get(props.session.id)?.actionId === intent.actionId
    )
  }
  /**
   * Enter was pressed while a send was in flight: the composer revision at
   * that moment. Sent once that send settles, only if nothing has changed.
   */
  let queuedSend: number | null = null
  /** A restored reply target whose message has not been fetched yet. */
  let pendingReplyToMessageId = ""

  /**
   * Everything about the draft that is not its text.
   *
   * File BYTES are deliberately not persisted — a reload cannot resurrect a
   * `File` — so attachments are recorded by name/size/type and the composer
   * tells the user which ones need re-attaching. The composer MODE is part of
   * this: without it a private "ask Ditto" question could come back in the box
   * that posts to the real conversation.
   */
  const draftMeta = (
    text = draft(),
    currentMentions = mentions()
  ): DraftMeta => {
    const liveMentions = activeConnectorMentions(text, currentMentions)
    return {
      composerMode: "thread",
      ...(sendIntent() ? { connectorSend: sendIntent() } : {}),
      ...(retryIntent() ? { connectorRetry: retryIntent() } : {}),
      ...(files().length > 0 || pendingReattach().length > 0
        ? {
            attachments: [
              ...files().map((file) => ({
                name: file.name,
                size: file.size,
                type: file.type,
                ...(completedFileDigests.get(file)
                  ? { sha256: completedFileDigests.get(file) }
                  : {}),
              })),
              ...pendingReattach(),
            ],
          }
        : {}),
      ...(replyTo()
        ? {
            replyTo: {
              messageId: replyTo()!.messageId,
              preview: replyTo()!.text.slice(0, 160),
              author: replyTo()!.senderName,
            },
          }
        : {}),
      ...(liveMentions.length > 0 ? { mentions: liveMentions } : {}),
    }
  }

  /**
   * Mirrors the composer into the draft store.
   *
   * The separate editor never replaces this original thread draft. An emptied
   * composer DISCARDS, which also cancels any keystroke still waiting on the
   * debounce so it cannot re-create the row just after a send cleared it.
   */
  const persistDraft = (text: string, currentMentions = mentions()): void => {
    if (props.privateMode) return
    const meta = draftMeta(text, currentMentions)
    // An empty composer is only truly empty if there is nothing to come back
    // to. A chosen reply target is content the user selected, and losing that
    // banner is a visible loss on its own — so discard only when the text AND
    // the restorable metadata are both gone.
    if (text === "" && !hasRestorableMeta(meta)) {
      composerDraft.discard()
      return
    }
    composerDraft.save(text, meta)
  }

  // Attachment, reply and mention changes belong to the stored draft too, but
  // only alongside text: an attachment-only "draft" would restore as an empty
  // composer, since the bytes cannot come back with it.
  createEffect(
    () => [files().length, replyTo()?.messageId ?? "", mentions().length],
    (_, previous) => {
      if (previous === undefined) return
      if (props.privateMode) return
      // A send just emptied the tray, reply and mentions; the stored record
      // keeps them until the provider confirms or rejects that send.
      if (untrack(composerClearedForSend)) return
      const text = draft()
      const meta = draftMeta()
      // Persist a reply target even with an empty textarea: picking a
      // message to answer must survive a remount by itself.
      //
      // And DISCARD — never merely skip — once nothing restorable is left.
      // Returning early here left the previously saved record in place, so
      // dismissing the reply banner did not stick: the next remount restored
      // the target the user had just cancelled. Explicit dismissal is a
      // decision and has to win.
      if (text === "" && !hasRestorableMeta(meta)) {
        composerDraft.discard()
        return
      }
      composerDraft.save(text, meta)
    }
  )

  /**
   * Clears composer state that belongs to the thread being left.
   *
   * `setDraftSignal`, NOT `setDraft`: persisting here would DISCARD the draft
   * saved for the thread being opened.
   */
  const resetComposerForSession = (resetEditor = true): void => {
    queuedSend = null
    cancelTyping()
    setDraftSignal("")
    lastAppliedDraft = null
    pendingReplyToMessageId = ""
    setFiles([])
    setReplyTo(null)
    if (resetEditor) {
      setEditing(null)
      setEditText("")
      setEditIntent(undefined)
      setSavingEdit(false)
      editFlight = null
      lastAppliedEditDraft = null
    }
    setMentions([])
    setMentionsRequested(false)
    setMentionCaret(0)
    setMentionHighlight(0)
    setSendIntent(undefined)
    setRetryIntent(undefined)
    setFailedSendActionId(undefined)
    setDiscordPermissionError(false)
    setRestoredAttachments([])
    if (fieldRef) fieldRef.style.height = ""
  }

  // Reset on a thread switch, then restore that thread's own draft — in ONE
  // effect, in this order, because the reverse order loses the draft.
  //
  // Runs on mount (a reload, a remount, a navigation back) and after a session
  // switch, and again if a newer copy arrives from the server. It never
  // overwrites text already in the box: whatever the user has typed since is
  // newer than anything being restored.
  let previousComposerScope: string | null = null
  // A restored reply target is a provider message id; the reply chip needs the
  // message itself, which may still be loading. Resolve it once it arrives.

  /**
   * Submit emptied the composer when it dispatched a send, so a failed or
   * rejected send brings its message back. Untouched since, it returns exactly
   * as it was and keeps its action id for a retry. Text typed meanwhile is the
   * user's too: the failed message goes back above it, never silently lost.
   */
  const mergedFailedSends = new Map<
    string,
    { prefix: string; reply: ConnectorMessage | null }
  >()
  const bringBackFailedSend = (
    captured: NonNullable<ReturnType<typeof sentDrafts.get>>
  ): void => {
    queuedSend = null
    const sent = captured.sent
    const current = draft()
    const owned = composerClearedForSend()
    // Retyped identically meanwhile: the text is already there, but the
    // failed message's files, reply and mentions still have to come back.
    const retyped = !owned && current.trim() === sent.text.trim()
    const merged = !owned && !retyped && current.trim() !== ""
    if (!retyped)
      setDraftSignal(merged ? `${sent.text}\n\n${current}` : sent.text)
    // Write only what is missing: Solid 2 effects have no equality, so even
    // an equal list re-runs the metadata mirror and saves the record again.
    const missingFiles = sent.files.filter((file) => !files().includes(file))
    if (missingFiles.length) setFiles((staged) => [...missingFiles, ...staged])
    const restoreReply = !replyTo() && !!captured.replyTo
    if (restoreReply) setReplyTo(captured.replyTo)
    // Merged with newer text, the failure may still turn out to be a lost
    // response: remember what was put back so a late receipt can take it out
    // again instead of inviting a duplicate send.
    if (merged)
      mergedFailedSends.set(captured.actionId, {
        prefix: `${sent.text}\n\n`,
        reply: restoreReply ? captured.replyTo : null,
      })
    const missingMentions = sent.mentions.filter(
      (mention) =>
        !mentions().some(
          (item) =>
            item.userId === mention.userId && item.label === mention.label
        )
    )
    if (missingMentions.length)
      setMentions((live) => [...missingMentions, ...live])
    flush()
    if (!owned) persistDraft(draft())
    queueMicrotask(() => {
      if (!disposed && fieldRef) autoGrow(fieldRef)
    })
  }

  const restoreThreadDraftAfterSendError = (
    text: string,
    forSessionID: string,
    actionId: string,
    _failedFiles: File[],
    error?: unknown
  ) => {
    // A failed send's message comes back to the composer (submit emptied it
    // on dispatch). Bind retries to every part of the failed message, never
    // just its caption.
    const captured = sentDrafts.get(forSessionID)
    // A message queued behind this send must not go out on its own now.
    if (forSessionID === props.session.id) queuedSend = null
    if (captured?.actionId === actionId) captured.failed = true
    // Removing an inactive account advances the version for the same active
    // Firebase principal. Its permission error still belongs here, while its
    // old draft does not. A replacement login must never inherit this error.
    if (
      captured &&
      (captured.actionId !== actionId ||
        captured.scope.uid !== activeDraftUid() ||
        captured.principal !== user())
    )
      return
    if (
      captured &&
      forSessionID === captured.sent.sessionID &&
      captured.scope.accountVersion === accountScopedStateVersion() &&
      isConnectorSendRejected(error, actionId, forSessionID)
    ) {
      // The provider refused this message; the user fixes it in the box.
      if (forSessionID === props.session.id && captured.actionId === actionId)
        bringBackFailedSend(captured)
      if (composerDraft.retireRejected(captured.scope, actionId)) {
        sentDrafts.delete(forSessionID)
        if (forSessionID === props.session.id) {
          if (sendIntent()?.actionId === actionId) setSendIntent(undefined)
          if (retryIntent()?.actionId === actionId) setRetryIntent(undefined)
        }
      }
      return
    }
    let retained = false
    const currentOwner =
      (!captured ||
        captured.scope.accountVersion === accountScopedStateVersion()) &&
      forSessionID === props.session.id
    // Even an edited draft can have a late receipt for the captured send.
    // Observe it so delivered files come out of the tray; the payload check
    // still limits the recovery banner to the unchanged intent.
    if (currentOwner) {
      setFailedSendActionId(actionId)
      const failure = toUserFacingError(error, t)
      setFailedSendReason({
        actionId,
        expected: isExpectedConnectorConflict(failure.code)
          ? `${failure.title}. ${failure.message}`
          : undefined,
        ref: failure.referenceId,
      })
    }
    if (currentOwner && captured?.actionId === actionId)
      bringBackFailedSend(captured)
    if (currentOwner && draft().trim() === text.trim() && sendIntent()) {
      setSendIntent({ ...sendIntent()!, actionId })
      flush()
      persistDraft(draft())
      retained = true
      flush()
    }
    if (
      forSessionID !== props.session.id ||
      platform() !== "discord" ||
      !isDiscordWebhookPermissionError(error)
    ) {
      // Solid 2 may defer the signal write until the current batch settles.
      // Use the captured failure for this decision and the same payload check
      // the banner uses after that write commits.
      return retained && recoveryActionId(actionId) === actionId
        ? false
        : undefined
    }
    setDiscordPermissionError(true)
    return {
      label: t(msg("Copy invite link")),
      onClick: () => void copyDiscordInviteLink(),
    }
  }

  const onThreadSendSuccess = (sent: SentThreadDraft) => {
    const captured = sentDrafts.get(sent.sessionID)
    if (!captured || sent.actionId !== captured.actionId) return
    const ownsIntent = sendIntent()?.actionId === captured.actionId
    if (failedSendActionId() === captured.actionId)
      setFailedSendActionId(undefined)
    composerDraft.discardSent(captured.scope, captured.actionId)
    sentDrafts.delete(sent.sessionID)
    if (sent.sessionID !== props.session.id) {
      mergedFailedSends.delete(sent.actionId)
      return
    }
    if (
      captured &&
      (captured.scope.uid !== activeDraftUid() ||
        captured.scope.accountVersion !== accountScopedStateVersion())
    )
      return
    if (props.privateMode) {
      // The private composer shares the draft endpoint and may now hold a
      // newer question. Clear only this hidden provider composer's signals.
      untrack(() => resetComposerForSession(false))
      return
    }
    // The provider has now acknowledged this operation. Newer text still
    // belongs to the user, but a future send must not retry this receipt.
    if (sendIntent()?.actionId === captured.actionId) setSendIntent(undefined)
    if (retryIntent()?.actionId === captured.actionId) setRetryIntent(undefined)
    // The files this send CONSUMED always come out of the tray, whoever owns
    // the composer now: they were delivered, and leaving them would have the
    // user send them twice. Identity-based, so a newly staged file stays.
    setFiles((current) => current.filter((file) => !sent.files.includes(file)))
    // The send consumed the files, so the "re-attach" note loses its
    // subject: leaving it up kept a confirmed send looking like a failed
    // one (the 2026-09-15 live report — banner still visible after the
    // message had delivered).
    setRestoredAttachments([])
    // Everything else is the composer's CURRENT intent, and is cleared only
    // if the composer has not moved on since this send was launched.
    // Ownership, not value equality: "send ok, then retype ok while it is in
    // flight" produces matching strings, so string equality would clear the
    // second one. A snapshot of the contents cannot tell them apart either.
    //
    // The sent reply target and mentions are cleared BEFORE the draft below
    // is persisted. Solid 2 applies the draft hydration of that save on the
    // next flush, after this handler; saved with the reply still attached,
    // that hydration found no reply on screen and restored the chip of the
    // message that had just been sent.
    if (ownsIntent) {
      if (replyTo()?.messageId === sent.replyToMessageId) {
        setReplyTo(null)
        pendingReplyToMessageId = ""
      }
      setMentions((current) =>
        current.filter(
          (mention) =>
            !sent.mentions.some(
              (item) =>
                item.userId === mention.userId && item.label === mention.label
            )
        )
      )
    }
    // A failure had put this message back above newer text; it was delivered
    // after all, so take back exactly what was restored.
    const merged = mergedFailedSends.get(sent.actionId)
    mergedFailedSends.delete(sent.actionId)
    if (merged && !ownsIntent) {
      if (draft().startsWith(merged.prefix))
        setDraftSignal(draft().slice(merged.prefix.length))
      // Identity, not id: a chip the user dismissed and picked again is theirs.
      if (merged.reply && replyTo() === merged.reply) {
        setReplyTo(null)
        pendingReplyToMessageId = ""
      }
      // One removal per sent mention: a fresh mention of the same person in
      // the newer text is the user's and stays.
      setMentions((current) => {
        const next = [...current]
        for (const item of sent.mentions) {
          const index = next.findIndex(
            (mention) =>
              mention.userId === item.userId && mention.label === item.label
          )
          if (index !== -1) next.splice(index, 1)
        }
        return next
      })
    }
    flush()
    persistDraft(draft())
    if (!ownsIntent) return
    if (draft().trim() === sent.text) {
      setDraft("")
      if (fieldRef) fieldRef.style.height = ""
    }
    if (fieldRef && !draft() && !editing()) fieldRef.style.height = ""
  }
  const thread = (local() ? useLocalConnectorMessages : useConnectorMessages)(
    () => props.session.id,
    {
      onSendError: restoreThreadDraftAfterSendError,
      onSendSuccess: onThreadSendSuccess,
    }
  )
  const sentBy = useConnectorSendOrigins(
    () => props.session,
    () => thread.messages()
  )
  // A receipt may arrive over realtime/refetch after the HTTP deadline. It
  // still confirms the captured operation; do not leave a delivered draft
  // inviting another retry, or consume edits made since that operation.
  createEffect(
    () => ({
      actionId: failedSendActionId(),
      sessionID: props.session.id,
      messages: thread.messages(),
      scope: composerDraft.scope(),
      scopeKey: composerDraft.scopeKey(),
      principal: user(),
      intent: sendIntent() ?? retryIntent(),
    }),
    ({ actionId, sessionID, messages, scope, scopeKey, principal, intent }) => {
      if (!actionId) return
      if (
        !messages.some(
          (message) => message.messageId && message.clientActionId === actionId
        )
      )
        return
      const captured = sentDrafts.get(sessionID)
      if (captured) {
        if (captured.actionId !== actionId) return
        queueMicrotask(() => {
          if (!disposed && sentDrafts.get(sessionID) === captured)
            onThreadSendSuccess(captured.sent)
        })
        return
      }
      // A remount has the persisted identity but no original File objects or
      // in-memory capture. Retire that receipt through the draft store; clear
      // visible input only when the restored send still owns it.
      if (!scope || intent?.actionId !== actionId) return
      queueMicrotask(() => {
        if (
          disposed ||
          composerDraft.scopeKey() !== scopeKey ||
          user() !== principal ||
          (sendIntent() ?? retryIntent())?.actionId !== actionId
        )
          return
        const ownsIntent = sendIntent()?.actionId === actionId
        if (ownsIntent) resetComposerForSession(false)
        else {
          if (retryIntent()?.actionId === actionId) setRetryIntent(undefined)
          if (failedSendActionId() === actionId)
            setFailedSendActionId(undefined)
          // A newer unsent file may also have lost its bytes on remount.
          // Retire only refs proven to belong to the confirmed payload.
          let sentAttachments: unknown
          try {
            sentAttachments = JSON.parse(intent.payload)?.[3]
          } catch {
            /* Opaque legacy identity cannot prove which refs were consumed. */
          }
          if (Array.isArray(sentAttachments)) {
            const sent = sentAttachments
            setRestoredAttachments((refs) =>
              refs.filter(
                (ref) =>
                  !ref.sha256 ||
                  !sent.some(
                    (file) =>
                      Array.isArray(file) &&
                      file.length === 4 &&
                      file[0] === ref.name &&
                      file[1] === ref.type &&
                      file[2] === ref.size &&
                      file[3] === ref.sha256
                  )
              )
            )
          }
        }
        flush()
        persistDraft(draft())
        // Mirror the current composer before recording the receipt. Otherwise
        // discardSent's cache update can hydrate consumed attachment refs back
        // into the missing-file note before this save reads its metadata.
        composerDraft.discardSent(scope, actionId)
      })
    }
  )
  createEffect(
    () => {
      const messages = thread.messages()
      if (!pendingReplyToMessageId) return undefined
      const found = messages.find(
        (message) => message.messageId === pendingReplyToMessageId
      )
      return found ? snapshot(found) : undefined
    },
    (found) => {
      if (!found) return
      pendingReplyToMessageId = ""
      untrack(() => {
        if (
          !editing() &&
          (!replyTo() || replyTo()?.messageId === found.messageId)
        )
          setReplyTo(found)
      })
    }
  )
  let lastAppliedEditDraft: string | null = null
  createEffect(
    () => {
      const resolvedEdit = editorDraft.hydration()
      const messageId = resolvedEdit?.meta?.editingMessageId
      return {
        scopeKey: composerDraft.scopeKey(),
        resolved: composerDraft.hydration(),
        resolvedEdit,
        canonical: messageId
          ? thread.messages().find((message) => message.messageId === messageId)
          : undefined,
      }
    },
    ({ scopeKey, resolved, resolvedEdit, canonical }) => {
      const switching =
        previousComposerScope !== null && previousComposerScope !== scopeKey
      if (
        previousComposerScope !== null &&
        previousComposerScope !== scopeKey
      ) {
        untrack(resetComposerForSession)
      }
      previousComposerScope = scopeKey
      if (resolvedEdit) {
        const identity = JSON.stringify([
          scopeKey,
          resolvedEdit.updatedAt,
          resolvedEdit.prompt,
          resolvedEdit.meta,
        ])
        const messageId = resolvedEdit.meta?.editingMessageId
        // Track canonical hydration even when the local editor draft arrives first.
        const savedEditing = resolvedEdit.meta?.editingMessage
        const restored =
          canonical ??
          (savedEditing &&
          savedEditing.messageId === messageId &&
          savedEditing.isFromSelf === true &&
          typeof savedEditing.id === "string" &&
          typeof savedEditing.sentAt === "string" &&
          Number.isFinite(Date.parse(savedEditing.sentAt))
            ? {
                ...savedEditing,
                text: resolvedEdit.prompt,
                clientActionId: "",
                senderAvatarUrl: "",
                replyToMessageId: "",
                reactions: [],
                attachments: [],
              }
            : undefined)
        if (identity !== lastAppliedEditDraft && (!messageId || restored))
          untrack(() => {
            const previouslyApplied = lastAppliedEditDraft
            lastAppliedEditDraft = identity
            if (!messageId) {
              if (previouslyApplied && editorDraft.isDurable()) {
                setEditing(null)
                setEditText("")
                setEditIntent(undefined)
                setSavingEdit(false)
                editFlight = null
              }
            } else if ((switching || !editing()) && restored) {
              setEditing(snapshot(restored))
              setEditText(resolvedEdit.prompt)
              setEditIntent(resolvedEdit.meta?.connectorSend)
            }
          })
      }
      if (!resolved) return
      // The provider composer and private Ditto ChatFeed share a durable draft
      // endpoint. Never restore a private prompt into the box that posts to the
      // real external conversation.
      if (resolved.meta?.composerMode === "ditto") return
      const identity = JSON.stringify([
        scopeKey,
        resolved.updatedAt,
        resolved.prompt,
        resolved.meta,
      ])
      if (identity === lastAppliedDraft) return
      const firstHydration = lastAppliedDraft === null
      lastAppliedDraft = identity
      untrack(() => {
        if (!switching && draft() !== "" && draft() !== resolved.prompt) return
        // The record of a send still in flight from THIS surface is not a
        // draft to restore: the composer was emptied on purpose. A remount
        // has no in-memory capture, so a reload still recovers it.
        if (
          !switching &&
          composerClearedForSend() &&
          (resolved.meta?.connectorSend?.actionId ??
            resolved.meta?.connectorRetry?.actionId) === sendIntent()?.actionId
        )
          return
        // Back on a thread whose send is still in flight from this surface:
        // keep the box empty (it was emptied on dispatch) but take the send's
        // intent back, so its receipt or failure is handled as before.
        const inFlight = sentDrafts.get(props.session.id)
        if (
          switching &&
          inFlight &&
          !inFlight.failed &&
          resolved.meta?.connectorSend?.actionId === inFlight.actionId
        ) {
          setSendIntent(resolved.meta.connectorSend)
          setRetryIntent(
            resolved.meta.connectorRetry ?? resolved.meta.connectorSend
          )
          return
        }
        const meta = resolved.meta
        setSendIntent(meta?.connectorSend)
        setRetryIntent(meta?.connectorRetry ?? meta?.connectorSend)
        // After navigation/remount, a persisted send is still unconfirmed.
        // Restore recovery from this scope's intent; never carry another
        // thread/account's transient failure ID through the reset.
        if (firstHydration || switching)
          setFailedSendActionId(
            (meta?.connectorSend ?? meta?.connectorRetry)?.actionId
          )
        // A reply-only draft restores nothing into the textarea, so the
        // text-equality shortcut must not skip its metadata.
        if (
          !switching &&
          draft() === resolved.prompt &&
          !hasRestorableMeta(meta)
        )
          return
        const draftWasEmpty = draft() === ""
        setDraftSignal(resolved.prompt)
        const restoredMentions = meta?.mentions?.length
          ? activeConnectorMentions(resolved.prompt, meta.mentions)
          : []
        // Only hydrate mentions on initial load, thread switch, or when an
        // empty composer receives a persisted draft. Re-applying mentions from
        // our own save echo creates a synchronous ping-pong loop between the
        // metadata-save effect and this hydration effect when mentions change.
        if (
          restoredMentions.length > 0 &&
          (firstHydration ||
            switching ||
            (draftWasEmpty && mentions().length === 0)) &&
          JSON.stringify(mentions()) !== JSON.stringify(restoredMentions)
        )
          setMentions(restoredMentions)
        // Only NEW attachment refs earn the re-attach banner. Every ordinary
        // save mirrors the attachment the user just staged, and its echo arrives
        // here with the same name/size/type — re-listing it claimed the file the
        // user is holding had vanished (the 2026-09-15 live report). Diffing
        // against what is already announced keeps the banner for a real reload,
        // where the tray is empty and every ref is genuinely gone.
        setRestoredAttachments((current) => {
          const known = new Set(
            current.map(
              (ref) =>
                `${ref.name}\u0000${ref.size}\u0000${ref.type}\u0000${ref.sha256 ?? ""}`
            )
          )
          const arriving = meta?.attachments ?? []
          const fresh = arriving.filter((ref) => {
            if (!switching && files().some((file) => fileMatchesRef(file, ref)))
              return false
            const key = `${ref.name}\u0000${ref.size}\u0000${ref.type}\u0000${ref.sha256 ?? ""}`
            if (known.has(key)) return false
            known.add(key)
            return true
          })
          return [...current, ...fresh]
        })
        pendingReplyToMessageId = meta?.replyTo?.messageId ?? ""
        if (meta?.replyTo && (switching || !replyTo())) {
          // The quoted parent can be outside the loaded page. Its saved ID still
          // owns the reply; never turn a recovered reply into a new loose message.
          setReplyTo({
            id: "",
            messageId: meta.replyTo.messageId,
            clientActionId: "",
            senderId: "",
            senderName: meta.replyTo.author ?? "",
            senderAvatarUrl: "",
            text: meta.replyTo.preview,
            sentAt: "",
            editedAt: "",
            replyToMessageId: "",
            reactions: [],
            isFromSelf: false,
            attachments: [],
          })
        }
        if (fieldRef && resolved.prompt)
          requestAnimationFrame(() => {
            if (fieldRef) autoGrow(fieldRef)
          })
      })
    }
  )

  const connections = useConnectorConnections(() => !local())
  const groupMeLoadFailed = useConnectorAutoSync(() =>
    local() ? null : props.session
  )
  const [whatsAppBackfill, setWhatsAppBackfill] = createSignal<
    "idle" | "loading" | "available" | "unavailable" | "error"
  >("idle")
  const [whatsAppBackfillFailure, setWhatsAppBackfillFailure] = createSignal<
    { syncing: boolean; message: string; ref?: string } | undefined
  >()
  let attemptedWhatsAppThread = ""
  const requestWhatsAppHistory = async () => {
    const sessionID = props.session.id
    const threadID = props.session.metadata?.threadId
    if (!threadID || whatsAppBackfill() === "loading") return
    setWhatsAppBackfill("loading")
    const result = await backfillWhatsAppThread(sessionID, threadID)
    if (props.session.id !== sessionID) return
    if (result.err) {
      // A sync already running is an expected refusal with its own copy; any
      // other failure keeps the generic one. Both show the reference.
      const failure = toUserFacingError(result.err, t)
      setWhatsAppBackfillFailure({
        syncing: getErrorCode(result.err) === "connection_sync_running",
        message: failure.message,
        ref: failure.referenceId,
      })
      setWhatsAppBackfill("error")
      return
    }
    if (result.ok.imported === 0) {
      setWhatsAppBackfill("unavailable")
      return
    }
    setWhatsAppBackfill("available")
    await thread.refresh()
  }
  let whatsAppHistoryThread = ""
  createEffect(
    () => `${user()?.uid ?? ""}:${props.session.id}`,
    (key) => {
      if (key !== whatsAppHistoryThread) {
        whatsAppHistoryThread = key
        setWhatsAppBackfill("idle")
        setWhatsAppBackfillFailure(undefined)
      }
    }
  )
  const canRequestWhatsAppOlder = () =>
    props.session.metadata?.provider?.toLowerCase() === "whatsapp" &&
    thread.messages().length > 0 &&
    !thread.hasMore() &&
    whatsAppBackfill() !== "unavailable" &&
    whatsAppBackfill() !== "error"
  createEffect(
    () => ({
      key: `${user()?.uid ?? ""}:${props.session.id}`,
      eligible:
        props.session.metadata?.provider?.toLowerCase() === "whatsapp" &&
        !thread.isPending() &&
        !thread.isError() &&
        thread.messages().length === 0,
    }),
    ({ key, eligible }) => {
      if (!eligible || attemptedWhatsAppThread === key) return
      attemptedWhatsAppThread = key
      void requestWhatsAppHistory()
    }
  )

  const isDesktopSyncedDiscord = createMemo(() => {
    const provider = props.session.metadata?.provider?.toLowerCase()
    return (
      !local() &&
      (provider === "discord" || provider === "googlemessages") &&
      props.session.metadata?.source === "desktop-local"
    )
  })
  const desktopSyncedProviderLabel = () =>
    props.session.metadata?.provider?.toLowerCase() === "googlemessages"
      ? "Google Messages"
      : "Discord"
  const [desktopDiscordHydrate, setDesktopDiscordHydrate] = createSignal<
    "idle" | "loading" | "done" | "offline" | "error"
  >("idle")
  const [desktopDiscordHasMore, setDesktopDiscordHasMore] = createSignal(true)
  const [desktopDiscordHydrateError, setDesktopDiscordHydrateError] =
    createSignal("")
  let attemptedDesktopDiscordThread = ""
  const desktopDiscordInFlight = new Set<string>()
  const requestDesktopDiscordHistory = async (beforeId = "") => {
    const sessionID = props.session.id
    const attemptKey = `${user()?.uid ?? ""}:${sessionID}`
    if (
      !isDesktopSyncedDiscord() ||
      desktopDiscordHydrate() === "loading" ||
      desktopDiscordInFlight.has(attemptKey)
    )
      return
    desktopDiscordInFlight.add(attemptKey)
    setDesktopDiscordHydrate("loading")
    setDesktopDiscordHydrateError("")
    try {
      const result = await hydrateDesktopThread(sessionID, {
        beforeId: beforeId || undefined,
        limit: 50,
      })
      if (props.session.id !== sessionID) {
        if (!beforeId && attemptedDesktopDiscordThread === attemptKey) {
          attemptedDesktopDiscordThread = ""
        }
        return
      }
      if (result.err) {
        const failure = toUserFacingError(result.err, t)
        setDesktopDiscordHydrateError(failure.message)
        setDesktopDiscordHydrate("error")
        if (beforeId) {
          toast.error(failure.message)
        }
        return
      }
      if (!result.ok.desktopOnline) {
        setDesktopDiscordHydrate("offline")
        if (beforeId) {
          toast.info(
            t(msg("Open Ditto Desktop to load older {{provider}} messages."), {
              provider: desktopSyncedProviderLabel(),
            })
          )
        }
        return
      }
      setDesktopDiscordHasMore(Boolean(result.ok.hasMore))
      setDesktopDiscordHydrate("done")
      await thread.refresh()
    } finally {
      desktopDiscordInFlight.delete(attemptKey)
    }
  }
  let desktopDiscordHistoryThread = ""
  createEffect(
    () => `${user()?.uid ?? ""}:${props.session.id}`,
    (key) => {
      if (key !== desktopDiscordHistoryThread) {
        desktopDiscordHistoryThread = key
        setDesktopDiscordHydrate("idle")
        setDesktopDiscordHasMore(true)
        setDesktopDiscordHydrateError("")
      }
    }
  )
  const canRequestDesktopDiscordOlder = () =>
    isDesktopSyncedDiscord() &&
    thread.messages().length > 0 &&
    Boolean(thread.messages()[0]?.messageId?.trim()) &&
    !thread.hasMore() &&
    desktopDiscordHasMore()
  const cloudDiscordDisplay = createMemo(() =>
    !local() && platform() === "discord"
      ? parseDiscordSessionDisplay(props.session)
      : null
  )

  // `.data` read untracked: a tracked read here registered this surface's
  // <Suspense> boundary, and the next connections refetch swapped the whole
  // surface out for its skeleton and back — blurring the composer and zeroing
  // the scroller — inside one task.
  const connection = createMemo(() => {
    if (local()) return localConnection(props.session)
    void user()?.uid // the connections key
    const resolved = connections.isPending
      ? null
      : connectionForProvider(
          untrackedQueryData(connections) ?? [],
          props.session.metadata?.provider
        )
    if (!resolved || !isDesktopSyncedDiscord()) return resolved
    const rawAcctId =
      props.session.metadata?.desktopAccountId ??
      props.session.metadata?.accountId
    const rawAcctLabel = props.session.metadata?.desktopAccountLabel
    const acctId = typeof rawAcctId === "string" ? rawAcctId.trim() : ""
    const acctLabel =
      typeof rawAcctLabel === "string" ? rawAcctLabel.trim() : ""
    const onlineAccounts = resolved.desktopAccounts ?? []
    const accountOnline = acctId
      ? onlineAccounts.includes(acctId)
      : Boolean(resolved.desktopOnline)
    return {
      ...resolved,
      capabilities: {
        canSend: accountOnline,
        canSendTyping: accountOnline && platform() === "discord",
        sendMode: accountOnline ? ("user" as const) : ("read_only" as const),
        sendHint: accountOnline
          ? acctLabel
            ? t(msg("Sends as {{account}} via Ditto Desktop"), {
                account: acctLabel,
              })
            : t(msg("Sends via Ditto Desktop"))
          : acctLabel
            ? t(msg("Open Ditto Desktop to reply as {{account}}"), {
                account: acctLabel,
              })
            : t(msg("Open Ditto Desktop to reply to this {{provider}} chat"), {
                provider: desktopSyncedProviderLabel(),
              }),
      },
    }
  })
  const cloudDiscordOnline = createMemo(() => {
    const conn = connection()
    if (!conn || !isDesktopSyncedDiscord()) return false
    const rawAcctId =
      cloudDiscordDisplay()?.accountId ||
      props.session.metadata?.desktopAccountId ||
      props.session.metadata?.accountId
    const acctId = typeof rawAcctId === "string" ? rawAcctId.trim() : ""
    const onlineAccounts = conn.desktopAccounts ?? []
    return acctId
      ? onlineAccounts.includes(acctId)
      : Boolean(conn.desktopOnline)
  })
  const cloudDiscordSyncTone = createMemo(() => {
    if (!isDesktopSyncedDiscord()) return null
    if (desktopDiscordHydrate() === "loading") {
      return {
        tone: "online" as const,
        label: t(msg("Syncing with Ditto Desktop…")),
      }
    }
    if (connection()?.syncPaused) {
      return { tone: "offline" as const, label: t(msg("Sync paused")) }
    }
    if (cloudDiscordOnline() && desktopDiscordHydrate() !== "offline") {
      return {
        tone: "online" as const,
        label: t(msg("Live via Ditto Desktop")),
      }
    }
    return { tone: "offline" as const, label: t(msg("Ditto Desktop offline")) }
  })
  createEffect(
    () => ({
      key: `${user()?.uid ?? ""}:${props.session.id}`,
      eligible:
        isDesktopSyncedDiscord() &&
        !thread.isPending() &&
        !thread.isError() &&
        (thread.messages().length === 0 || cloudDiscordOnline()),
    }),
    ({ key, eligible }) => {
      if (!eligible || attemptedDesktopDiscordThread === key) return
      attemptedDesktopDiscordThread = key
      void requestDesktopDiscordHistory("")
    }
  )
  const labels = useTelegramLabels()
  const telegramDM = createMemo(() => {
    if (
      local() ||
      props.session.metadata?.provider !== "telegram" ||
      connections.isPending
    )
      return
    return telegramContact(
      user()?.uid,
      props.session,
      untrackedQueryData(connections) ?? []
    )
  })
  const composer = createMemo(() =>
    connectorComposerState({
      provider: props.session.metadata?.provider?.toLowerCase(),
      threadKind:
        props.session.metadata?.connectorThreadKind?.trim() ||
        props.session.metadata?.threadKind?.trim(),
      connection: connection(),
    })
  )
  const threadSendDisclosure = createMemo(() => {
    if (!composer().enabled || platform() === "groupme") return ""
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
  // <For> uses object identity. Polling rebuilds the decorated wrappers, so
  // reconcile them by durable identity to preserve focus and open menus while
  // still updating edited messages, reactions, and sender-run decoration.
  const [stableItems, setStableItems] = createStore<
    Array<
      | (ConnectorPlatformItem & { id: string })
      | { kind: "private"; id: string; sentAt: Date; memory: Memory }
    >
  >([])
  // The conversation whose loaded transcript `stableItems` holds. The rows are
  // copied by the effect below, one pass after a switch or a load, so until
  // this matches they are the previous conversation's rows, or none at all.
  const [stableItemsSessionID, setStableItemsSessionID] = createSignal<
    string | null
  >(null)
  const replyThreads = createMemo(() =>
    foldsReplies() ? splitConnectorReplyThreads(thread.messages()) : undefined
  )
  const shownMessages = () =>
    props.threadRootId
      ? connectorThreadMessages(thread.messages(), props.threadRootId)
      : (replyThreads()?.conversation ?? thread.messages())
  const replyThreadOf = (message: ConnectorMessage) =>
    props.threadRootId || !message.messageId
      ? undefined
      : replyThreads()?.threads.get(connectorThreadRootId(message))

  // Which threads hold replies this device has not shown yet. A reply does not
  // move the conversation, so without this nothing says where it landed.
  const [seenThreads, setSeenThreads] = createSignal(
    untrack(() => readSeenReplyThreads(user()?.uid ?? "", props.session.id))
  )
  createEffect(
    () => ({
      uid: user()?.uid ?? "",
      sessionID: props.session.id,
      open: replyThreads()?.threads.get(
        props.openThreadRootId ?? props.threadRootId ?? ""
      ),
    }),
    ({ uid, sessionID, open }) => {
      if (props.threadRootId) return
      const seen = readSeenReplyThreads(uid, sessionID)
      const next = open ? withSeenReplyThread(seen, open) : seen
      if (next !== seen) writeSeenReplyThreads(uid, sessionID, next)
      setSeenThreads(next)
    }
  )
  const unseenThreads = createMemo(() =>
    props.threadRootId || props.privateMode
      ? []
      : unseenReplyThreads(
          replyThreads()?.threads.values() ?? [],
          seenThreads()
        ).filter((thread) => thread.rootId !== props.openThreadRootId)
  )

  createEffect(
    () => {
      const next = buildConnectorChatItems(shownMessages()).map((item) => ({
        ...item,
        kind: "platform" as const,
        id: JSON.stringify([
          props.session.id,
          item.message.messageId || item.message.id,
        ]),
      }))
      // Reconciliation mutates its owned graph; never adopt query-cache objects.
      const privateItems = (props.privateMessages ?? []).map((memory) => ({
        kind: "private" as const,
        // The id the turn was first drawn with, so a private turn keeps its
        // row while it moves from `remote-<turn>` to its saved pair id.
        id: JSON.stringify([
          props.session.id,
          "private",
          messageRenderKey(memory.id),
        ]),
        // Persisted query history can contain JSON timestamps before schema
        // coercion. Normalize at the timeline boundary, as ChatFeed does.
        sentAt:
          memory.timestamp instanceof Date
            ? memory.timestamp
            : new Date(memory.timestamp),
        memory,
      }))
      const timeline = [...next, ...privateItems].sort(
        (a, b) => (a.sentAt.getTime() || 0) - (b.sentAt.getTime() || 0)
      )
      for (let index = 0; index < timeline.length; index++) {
        const item = timeline[index]
        if (item.kind !== "platform") continue
        if (timeline[index - 1]?.kind === "private") item.continuation = false
        if (timeline[index + 1]?.kind === "private") item.endOfRun = true
      }
      return {
        timeline: structuredClone(snapshot(timeline)),
        sessionID: thread.isPending() ? null : props.session.id,
      }
    },
    ({ timeline, sessionID }) => {
      setStableItems(reconcile(timeline, "id"))
      setStableItemsSessionID(sessionID)
    }
  )
  const items = () => stableItems

  // ------------------------------------------------------------- scrolling
  let scrollRef: HTMLDivElement | undefined
  const setScrollRef = (element: HTMLDivElement): void => {
    scrollRef = element
    requestAnimationFrame(refreshScrollControl)
  }
  const [pinned, setPinned] = createSignal(true)
  const [showJumpToLatest, setShowJumpToLatest] = createSignal(false)
  const [dragging, setDragging] = createSignal(false)

  // A root is older than its replies and history loads newest first, so a
  // thread reads back to its root; a conversation whose newest page was mostly
  // replies reads on until there is something to show. Both stop early.
  const threadRootLoaded = () =>
    !props.threadRootId ||
    thread
      .messages()
      .some((message) => message.messageId === props.threadRootId)
  let foldedPagesLoaded = 0
  let foldedPagesSession = ""
  const [threadRootUnavailable, setThreadRootUnavailable] = createSignal(false)
  createEffect(
    () => ({
      sessionID: props.session.id,
      wanted:
        foldsReplies() &&
        !thread.isPending() &&
        !thread.isFetchingOlder() &&
        (props.threadRootId
          ? !threadRootLoaded()
          : pinned() &&
            (replyThreads()?.threads.size ?? 0) > 0 &&
            shownMessages().length < SHORT_CONVERSATION_ROWS),
      hasMore: thread.hasMore(),
      loaded: thread.messages().length,
    }),
    ({ sessionID, wanted, hasMore }) => {
      if (foldedPagesSession !== sessionID) {
        foldedPagesSession = sessionID
        foldedPagesLoaded = 0
      }
      if (!wanted) return
      const limit = props.threadRootId
        ? THREAD_ROOT_MAX_PAGES
        : SHORT_CONVERSATION_MAX_PAGES
      if (!hasMore || foldedPagesLoaded >= limit) {
        setThreadRootUnavailable(true)
        return
      }
      foldedPagesLoaded += 1
      // Background reading: scrolling up offers the same page with its error.
      void Promise.resolve(thread.fetchOlder()).catch(() => {
        foldedPagesLoaded = limit
        setThreadRootUnavailable(true)
      })
    }
  )

  /**
   * Until this moment, follow the stream's growth to the bottom even if the
   * reader no longer counts as pinned. A just-sent message with an image grows
   * a frame or two AFTER it renders (the picture gets its height on load), and
   * that growth pushes the bubble past the pin threshold — leaving the user
   * looking at the top of the thing they just sent.
   */
  let followSendUntil = 0
  let followingPrivateTurn = false
  let privatePendingInitialized = false
  createEffect(
    () => props.privatePendingMessageId,
    (id) => {
      if (!privatePendingInitialized) {
        privatePendingInitialized = true
        return
      }
      if (!id && followingPrivateTurn) {
        followingPrivateTurn = false
        followSendUntil = Date.now() + SEND_FOLLOW_MS
        setPinned(true)
        requestAnimationFrame(scrollToBottom)
        return
      }
      if (!id || id.startsWith("remote-") || !props.privateMode) return
      followingPrivateTurn = true
      setPinned(true)
      rememberConnectorScrollAnchor(readerKey(), null)
      anchorRestorePending = false
      followSendUntil = Date.now() + SEND_FOLLOW_MS
      requestAnimationFrame(scrollToBottom)
    }
  )

  const isAtBottom = (el: HTMLElement): boolean =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= PIN_THRESHOLD_PX

  const refreshScrollControl = (): void => {
    const el = scrollRef
    setShowJumpToLatest(
      !!el && el.scrollHeight > el.clientHeight + 1 && !isAtBottom(el)
    )
  }

  const jumpLatestPress = createJumpLatestPress()
  const jumpToLatest = (): void => {
    declareIntentionalScroll()
    setPinned(true)
    rememberConnectorScrollAnchor(readerKey(), null)
    scrollToBottom()
    refreshScrollControl()
  }

  /**
   * When the reader last did something that could scroll this container.
   *
   * Needed to tell an unconsented reset apart from a deliberate move. NOTE the
   * shared `installScrollResetGuard` is deliberately NOT used here: it assumes
   * the top is never a resting place, and it re-probes on every subtree
   * mutation. Both hold for the Ditto feed and neither holds for a paged
   * connector transcript, where the top of the loaded page is exactly where
   * `loadOlder` leaves you and the rows mutate constantly (polling, reactions,
   * typing notices). Wired up here it fought the surface's own programmatic
   * scrolls: the reaction picker never became stable because a restore probe
   * was rewriting scrollTop behind it, which is what
   * v2-connector-message-parity caught.
   */
  let lastUserScrollIntentAt = Number.NEGATIVE_INFINITY
  let olderIntentUntil = 0
  let lastObservedScrollTop = 0
  let touchStartY: number | undefined
  let olderLoadFailed = false
  let olderFailureAt = 0
  // A cold open follows layout growth until the reader actually scrolls.
  // Browser scroll events while rows or media settle are not user intent and
  // can otherwise clear `pinned` before the newest row has finished landing.
  let coldOpenFollow = true
  let lastFollowHeight = 0
  let lastFollowViewport = 0
  let lastFollowTop = 0
  type PagingAnchor = {
    sessionID: string
    readerKey: string
    scroller: HTMLElement
    fallback: { node: HTMLElement; top: number } | null
    row: ReturnType<typeof captureConnectorScrollAnchor>
  }
  let pagingAnchor: PagingAnchor | null = null
  let pendingPaging: PagingAnchor | null = null
  let gestureScrollPending = false
  let scrollbarDragging = false
  const followPagingGesture = (el: HTMLElement): void => {
    if (pendingPaging?.scroller !== el) return
    const { fallback, row } = captureConnectorPagingAnchor(el, PIN_THRESHOLD_PX)
    pendingPaging.fallback = fallback
    pendingPaging.row = row
    pagingAnchor = pendingPaging
  }
  // True means the pending page owns landing, even while its DOM anchor is
  // temporarily unmeasurable. Falling through would run bottom-follow logic
  // and move the reader before the anchor can be measured again.
  const holdPagingPosition = (): boolean => {
    const anchor = pagingAnchor
    if (
      !anchor ||
      anchor.sessionID !== props.session.id ||
      anchor.readerKey !== readerKey() ||
      anchor.scroller !== scrollRef
    )
      return false
    if (anchor.row && restoreConnectorScrollAnchor(anchor.scroller, anchor.row))
      return true
    const fallback = anchor.fallback
    if (
      fallback &&
      anchor.scroller.clientHeight > 0 &&
      fallback.node.isConnected &&
      anchor.scroller.contains(fallback.node)
    ) {
      const rect = fallback.node.getBoundingClientRect()
      if (rect.height > 0) anchor.scroller.scrollTop += rect.top - fallback.top
    }
    return true
  }
  const noteUserScrollIntent = (event: Event): void => {
    if (
      event.type === "pointerdown" &&
      event instanceof MouseEvent &&
      event.button !== 0
    )
      return
    const interactiveTarget =
      event.target instanceof Element &&
      event.target.closest("button, a, input, textarea, [contenteditable]")
    const scrollKey =
      event instanceof KeyboardEvent &&
      [
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        " ",
      ].includes(event.key)
    const touchEvent =
      typeof TouchEvent !== "undefined" && event instanceof TouchEvent
    if (touchEvent && event.type === "touchstart") {
      touchStartY = event.touches[0]?.clientY
    }
    const towardOlder =
      (typeof WheelEvent !== "undefined" &&
        event instanceof WheelEvent &&
        event.deltaY < 0) ||
      (event instanceof KeyboardEvent &&
        (event.key === "ArrowUp" ||
          event.key === "PageUp" ||
          event.key === "Home" ||
          (event.key === " " && event.shiftKey))) ||
      (touchEvent &&
        event.type === "touchmove" &&
        touchStartY !== undefined &&
        (event.touches[0]?.clientY ?? touchStartY) > touchStartY + 8)
    // Scrollbar drags begin on the scroller, then report direction through
    // scroll events. Do not fetch until the position actually moves older.
    const scrollbarPress = !!(
      event.type === "pointerdown" &&
      event instanceof MouseEvent &&
      scrollRef &&
      isScrollbarPointerDown(event, scrollRef)
    )
    if (scrollbarPress) {
      scrollbarDragging = true
      if (olderLoadFailed && Date.now() - olderFailureAt > 3000)
        olderLoadFailed = false
      olderIntentUntil = Date.now() + 3000
    }
    if (towardOlder && !interactiveTarget) {
      if (olderLoadFailed && Date.now() - olderFailureAt > 3000)
        olderLoadFailed = false
      olderIntentUntil = Date.now() + 3000
      // A gesture at the end of a short feed produces no scroll event.
      if (scrollRef && scrollRef.scrollTop <= 1) {
        queueMicrotask(() => maybeLoadOlder(scrollRef))
      }
    }
    if (
      event.type === "wheel" ||
      event.type === "touchmove" ||
      (event.type === "pointerdown" &&
        event instanceof MouseEvent &&
        event.button === 0 &&
        !interactiveTarget &&
        (event.target !== scrollRef || scrollbarPress)) ||
      (scrollKey && !interactiveTarget)
    ) {
      pagingAnchor = null
      gestureScrollPending = true
    }
    lastUserScrollIntentAt = Date.now()
    coldOpenFollow = false
    followingPrivateTurn = false
    followSendUntil = 0
  }
  /** Suppresses one restore after a scroll this surface performed on purpose. */
  const declareIntentionalScroll = (): void => {
    pagingAnchor = null
    lastUserScrollIntentAt = Date.now()
    coldOpenFollow = false
  }
  let lastUnconsentedRecoveryAt = 0

  /**
   * Handles a scroll that landed at the very top without the reader asking.
   *
   * This is the measured cause of the reported "view jumps to the top":
   * browser/OS scroll restoration or a content-height collapse forces
   * scrollTop to 0, and because this surface's pin flag comes straight off the
   * raw scroll event the reset ALSO cleared `pinned`, disabling the
   * auto-follow that would otherwise have recovered. The reader was left at
   * the top of the transcript for every one of the next 90 frames.
   *
   * Returns true when it put them back, so the caller does not then record the
   * top as the reader's own position.
   */
  const recoverFromUnconsentedReset = (el: HTMLElement): boolean => {
    if (el.scrollTop > TOP_RESET_TOLERANCE_PX) return false
    if (Date.now() - lastUserScrollIntentAt <= USER_SCROLL_GRACE_MS)
      return false
    const anchor = connectorScrollAnchor(readerKey())
    if (!anchor) {
      // A cold-open reader has no saved anchor. Layout can still reset the
      // scroller to zero while the dock settles; do not record that reset as
      // user intent and disable the initial bottom pin.
      if (
        pinned() &&
        el.clientHeight > 0 &&
        el.scrollHeight > el.clientHeight + PIN_THRESHOLD_PX
      ) {
        scrollToBottom()
        return true
      }
      return false
    }
    // One recovery per burst: a reset that repeats every frame must not turn
    // into a fight that never settles.
    if (Date.now() - lastUnconsentedRecoveryAt < USER_SCROLL_GRACE_MS) {
      return false
    }
    if (restoreConnectorScrollAnchor(el, anchor)) {
      lastUnconsentedRecoveryAt = Date.now()
      return true
    }
    // Reset to the top, and the remembered row is not among the loaded rows:
    // the transcript was replaced under the reader (a refetch after a resync
    // returned different ids, or their message was deleted). There is no
    // place to put them back; leaving them at the top of a page they never
    // scrolled to is the strand this guard exists to prevent. Cold-open
    // behaviour instead. Measured: a reseeded transcript collapsed the
    // scroller to 0/4972 and the reader sat there for the whole window.
    if (
      el.clientHeight <= 0 ||
      el.querySelectorAll("[data-message-id]").length === 0 ||
      el.querySelector(`[data-message-id="${CSS.escape(anchor.messageId)}"]`)
    ) {
      return false
    }
    rememberConnectorScrollAnchor(readerKey(), null)
    lastUnconsentedRecoveryAt = Date.now()
    coldOpenFollow = true
    setPinned(true)
    scrollToBottom()
    return true
  }

  /**
   * Records where the reader is, so a remount can put them back.
   *
   * Returning to the bottom forgets the anchor: at that point "newest
   * message" IS where they want to be, and a stale anchor would fight the
   * cold-open behaviour on the next open.
   */
  const rememberReaderAnchor = (): void => {
    if (!scrollRef) return
    // While a restore is still owed, the scroller's position is OURS, not the
    // reader's: a remount lands at the bottom and the cold-open follow keeps
    // it there. Recording that would delete the very anchor we are about to
    // put them back on — measured: the retry found nothing to restore because
    // the automatic bottoming had already cleared it.
    if (anchorRestorePending || pagingAnchor) return
    rememberConnectorScrollAnchor(
      readerKey(),
      captureConnectorScrollAnchor(scrollRef, PIN_THRESHOLD_PX)
    )
  }

  // Owed while a remembered place has not been put back yet. Set by the
  // landing effect below, for the mounted thread and again on every switch.
  let anchorRestorePending = false
  let anchorRestoreFramesLeft = 0
  let anchorRestoreScheduled = false

  /**
   * Tries to restore the reader's anchor over the next few frames.
   *
   * A remount arrives with an empty transcript: the rows appear one or two
   * frames later, and the scroll container reaches its final height later
   * still, so there is nothing to measure against at mount. This is bounded
   * (a fixed frame budget, cancelled the moment it succeeds) rather than a
   * wait on a timer — the same shape the scroll-reset guard uses for its own
   * restore window.
   */
  const scheduleAnchorRestore = (): void => {
    if (!anchorRestorePending) return
    anchorRestoreFramesLeft = ANCHOR_RESTORE_FRAMES
    if (anchorRestoreScheduled) return
    anchorRestoreScheduled = true
    const step = () => {
      anchorRestoreScheduled = false
      // A transcript that started reloading (a reset) is not missing the row;
      // the landing effect owns the restore again once the rows are back.
      if (!anchorRestorePending || thread.isPending()) return
      if (restoreReaderAnchor()) {
        anchorRestorePending = false
        return
      }
      // A pending history read can keep the surface detached on the first
      // landing pass. Once it is laid out, a missing row is an orphaned
      // anchor, not a reason to paint at the top for the whole retry budget.
      if (
        scrollRef &&
        scrollRef.clientHeight > 0 &&
        scrollRef.querySelector("[data-message-id]") &&
        !anchorRowLoaded()
      ) {
        anchorRestorePending = false
        rememberConnectorScrollAnchor(readerKey(), null)
        coldOpenFollow = true
        setPinned(true)
        scrollToBottom()
        return
      }
      if (anchorRestoreFramesLeft <= 0) {
        // The anchor row never arrived — the transcript has not paged back
        // that far, or the message is gone. Stop owing a restore so the
        // reader's own scrolling is recorded again, and give them the
        // cold-open behaviour: the newest message, not a scroller left at 0
        // (or at the previous thread's clamped position).
        anchorRestorePending = false
        coldOpenFollow = true
        if (pinned()) scrollToBottom()
        return
      }
      anchorRestoreFramesLeft -= 1
      anchorRestoreScheduled = true
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  /**
   * Puts a returning mid-history reader back where they were, if we know.
   * Returns false when there is nothing to restore, so the caller falls back
   * to the bottom instead of guessing.
   */
  const restoreReaderAnchor = (): boolean => {
    if (!scrollRef) return false
    const anchor = connectorScrollAnchor(readerKey())
    if (!anchor) return false
    if (!restoreConnectorScrollAnchor(scrollRef, anchor)) return false
    coldOpenFollow = false
    setPinned(isAtBottom(scrollRef))
    return true
  }

  const scrollToBottom = (): void => {
    if (!scrollRef) return
    scrollRef.scrollTop = scrollRef.scrollHeight
    if (coldOpenFollow) {
      lastFollowHeight = scrollRef.scrollHeight
      lastFollowViewport = scrollRef.clientHeight
      lastFollowTop = scrollRef.scrollTop
    }
  }

  /**
   * Tells the platform the user is typing, from the composer's own keystrokes.
   *
   * Fire-and-forget on purpose: nothing about the message depends on it, so a
   * failure is silent rather than a toast about a feature the user did not ask
   * for.
   */
  const pingTyping = (): void => {
    if (
      !composer().enabled ||
      connection()?.capabilities?.canSendTyping !== true
    )
      return
    const now = Date.now()
    // The platform's own status lasts seconds, and the server throttles too;
    // this just avoids a request we already know would be dropped.
    if (
      typingSessionID === props.session.id &&
      now - typingPingedAt < TYPING_PING_INTERVAL_MS
    ) {
      return
    }
    typingSessionID = props.session.id
    typingPingedAt = now
    if (local()) {
      const selected = localSelection()
      const accountId = resolveConversationAccountId(
        "discord",
        selected?.conversation
      )
      if (
        selected?.service === "discord" &&
        selected.conversation &&
        accountId &&
        localBridge()?.channelTyping
      ) {
        void localBridge()
          .channelTyping?.(
            "discord",
            selected.conversation.id,
            accountId,
            selected.conversation.guildId
          )
          .catch(() => {})
      }
      return
    }
    void setConnectorTyping(props.session.id, "typing")
  }

  /**
   * Stops the typing status wherever it was last announced.
   *
   * Only sends when there is something to stop, so switching threads without
   * typing costs nothing — and when there IS something, it goes to the thread
   * that is actually showing it.
   */
  const cancelTyping = (): void => {
    if (!typingSessionID) return
    const sessionID = typingSessionID
    typingSessionID = ""
    typingPingedAt = 0
    if (local()) return
    void setConnectorTyping(sessionID, "cancel")
  }

  // Leaving the surface entirely (a thread switch recreates it) must stop the
  // status too, or it lingers for its full six seconds on someone else's
  // screen after the user has gone.
  onCleanup(cancelTyping)
  createEffect(
    () => props.privateMode,
    (privateMode) => {
      if (privateMode) cancelTyping()
    }
  )

  onSettled(() => {
    // Where the reader lands — newest message, or their remembered place — is
    // decided by the landing effect below, before the frame with the rows
    // paints. This only installs the listeners.
    if (!scrollRef) return

    // Note the reader's own scroll gestures, so an unconsented reset can be
    // told apart from a deliberate move to the top of the loaded history.
    for (const name of USER_SCROLL_EVENTS) {
      scrollRef.addEventListener(name, noteUserScrollIntent, { passive: true })
    }
    const ownerDocument = scrollRef.ownerDocument
    const endScrollbarDrag = () => {
      if (scrollbarDragging && scrollRef) followPagingGesture(scrollRef)
      scrollbarDragging = false
    }
    ownerDocument.addEventListener("pointerup", endScrollbarDrag)
    ownerDocument.addEventListener("pointercancel", endScrollbarDrag)
    ownerDocument.defaultView?.addEventListener("blur", endScrollbarDrag)
    const cleanup = () => {
      for (const name of USER_SCROLL_EVENTS) {
        scrollRef?.removeEventListener(name, noteUserScrollIntent)
      }
      ownerDocument.removeEventListener("pointerup", endScrollbarDrag)
      ownerDocument.removeEventListener("pointercancel", endScrollbarDrag)
      ownerDocument.defaultView?.removeEventListener("blur", endScrollbarDrag)
    }

    // The container reaches its final size a few frames after mount (surface
    // transition, fonts, the mobile drawer settling), and content height grows
    // as bubbles lay out. While the reader is pinned, follow every size change
    // to the bottom — this is what makes the cold open land on the newest
    // message on every viewport. A restored mid-history anchor is NOT pinned,
    // so it is left alone.
    if (typeof ResizeObserver === "undefined") return cleanup
    const observer = new ResizeObserver(() => {
      refreshScrollControl()
      if (holdPagingPosition()) return
      if (anchorRestorePending) return
      if (!pinned() && !coldOpenFollow && Date.now() > followSendUntil) return
      setPinned(true)
      scrollToBottom()
    })
    observer.observe(scrollRef)
    const stream = scrollRef.querySelector(".connector-chat-stream")
    if (stream) observer.observe(stream)
    return () => {
      cleanup()
      observer.disconnect()
    }
  })

  /**
   * Puts the reader where they belong, BEFORE the frame paints.
   *
   * Runs for the mounted thread, on every thread switch, whenever the row
   * count changes (a new message, an older page, a remount filling in) and
   * along the streaming private response. One effect, keyed on the thread as
   * well as the rows, for three measured reasons:
   *
   * 1. A cached thread switch does NOT recreate this surface, so the previous
   *    thread's `pinned` flag and scrollTop were simply inherited: parked at
   *    the top of A, opening B showed B at the top too, for as long as the
   *    reader cared to look. Two fully paged threads also have the same row
   *    count, so an effect keyed on the count alone never ran for the switch.
   * 2. The bottom pin and the anchor restore both waited for a
   *    requestAnimationFrame, and a scroller detached for a moment (see
   *    untrackedQueryData) or measured against stale rows was left at the
   *    top or short of the bottom until the next trigger — the "jumps to the
   *    top, then the bottom" of the reports. The landing below runs in a
   *    microtask after the rows are in the DOM and before the browser paints,
   *    so the first painted frame is already the final position; the rAF
   *    stays only as a second pass for layout that settles later (fonts,
   *    media).
   * 3. `pinned` is re-checked INSIDE that frame. It can change between
   *    scheduling and running — a mid-history restore lands in a rAF of its
   *    own, and a follow queued while the fresh surface still counted as
   *    pinned used to run afterwards and drag the reader back to the bottom.
   *
   * The reset for a switch lives HERE rather than in the composer reset so the
   * two cannot race: Solid makes no promise about the order of two effects.
   */
  let landedSessionID: string | null = null
  let landingToken = 0
  onCleanup(() => {
    landingToken += 1
    pagingAnchor = null
    pendingPaging = null
  })
  /** The remembered row is among the loaded rows (so a restore can succeed). */
  const anchorRowLoaded = (): boolean => {
    const anchor = connectorScrollAnchor(readerKey())
    return (
      !!anchor &&
      !!scrollRef?.querySelector(
        `[data-message-id="${CSS.escape(anchor.messageId)}"]`
      )
    )
  }
  const land = (): void => {
    if (holdPagingPosition()) return
    if (anchorRestorePending) {
      // Try now: the rows are in the DOM. A container that is not laid out
      // yet (a remount still behind its Suspense fallback) says so, and the
      // bounded frame retry takes over.
      if (restoreReaderAnchor()) {
        anchorRestorePending = false
        return
      }
      if (!scrollRef || scrollRef.clientHeight <= 0 || anchorRowLoaded()) {
        scheduleAnchorRestore()
        return
      }
      // Laid out, rows present, remembered row not among them: it is beyond
      // the loaded page or was deleted. Cold-open behaviour, right now.
      anchorRestorePending = false
      coldOpenFollow = true
    }
    if (!pinned() && !coldOpenFollow) return
    scrollToBottom()
    requestAnimationFrame(() => {
      if ((!pinned() && !coldOpenFollow) || anchorRestorePending) return
      scrollToBottom()
    })
  }
  createEffect(
    () => ({
      sessionID: props.session.id,
      count: items().length,
      // Rows that are not this conversation's yet count as loading. Reading
      // them as settled dropped the remembered place on every return: they
      // looked like an empty chat, or like one without the remembered row.
      loading:
        thread.isPending() || stableItemsSessionID() !== props.session.id,
    }),
    ({ sessionID, count, loading }) => {
      // A transcript reloading in place (a cache reset of this thread) refills
      // exactly like a mount does, so it lands the same way: on the reader's
      // remembered place, owed before the emptied scroller's clamp is recorded.
      if (sessionID !== landedSessionID || loading) {
        pagingAnchor = null
        pendingPaging = null
        gestureScrollPending = false
        scrollbarDragging = false
        landedSessionID = sessionID
        // Nothing the previous thread left behind applies here.
        setPinned(true)
        followSendUntil = 0
        lastUserScrollIntentAt = Number.NEGATIVE_INFINITY
        olderIntentUntil = 0
        lastObservedScrollTop = 0
        touchStartY = undefined
        olderLoadFailed = false
        olderFailureAt = 0
        lastUnconsentedRecoveryAt = 0
        anchorRestoreFramesLeft = 0
        anchorRestorePending = connectorScrollAnchor(readerKey()) !== undefined
        coldOpenFollow = !anchorRestorePending
        lastFollowHeight = 0
        lastFollowViewport = 0
        lastFollowTop = 0
        setShowJumpToLatest(false)
      }
      // Whatever this run decides, a landing queued for the previous rows is
      // stale now.
      const token = ++landingToken
      // A remount, an uncached switch and a reset arrive with the transcript
      // still loading; the rows land a moment later and this runs again.
      if (loading) return
      if (count === 0) {
        // Settled empty: there is no row to restore to, so stop owing one.
        // A failed load keeps the debt for the recovery poll's rows.
        if (!thread.isError()) anchorRestorePending = false
        return
      }
      // NOT synchronously. The store this effect keys on is written at once,
      // but the <For> that renders it is a computation Solid queues behind
      // the current batch of effects — so right here the DOM, and with it
      // the scroller's height, still describes the PREVIOUS rows. Measured:
      // opening B after A wrote scrollTop against A's 2136px of content,
      // B's 5110px arrived a moment later, and the reader sat at 1498/4472
      // with `pinned` cleared by the resulting scroll event. A microtask
      // runs after that queue drains and before the frame paints, so the
      // landing is both measured against the right rows and invisible.
      queueMicrotask(() => {
        if (token !== landingToken) return
        land()
        refreshScrollControl()
      })
    }
  )

  const loadOlder = (retried = false): void => {
    const el = scrollRef
    if (
      !el ||
      thread.isFetchingOlder() ||
      props.isLoadingOlderPrivateMessages ||
      whatsAppBackfill() === "loading" ||
      desktopDiscordHydrate() === "loading" ||
      olderLoadFailed ||
      // A thread whose first message is loaded has nothing older to read.
      (!!props.threadRootId && threadRootLoaded()) ||
      (!thread.hasMore() &&
        !props.hasOlderPrivateMessages &&
        !canRequestWhatsAppOlder() &&
        !canRequestDesktopDiscordOlder())
    )
      return
    // A DOM anchor also covers private rows without a provider message ID.
    // Never infer prepend height from total growth: live rows can append below.
    const { fallback, row } = captureConnectorPagingAnchor(el, PIN_THRESHOLD_PX)
    const anchor = {
      fallback,
      sessionID: props.session.id,
      readerKey: readerKey(),
      scroller: el,
      row,
    }
    // Realtime rows can arrive before the page response. Keep the original
    // visible row anchored throughout that interval, including a failed reply.
    declareIntentionalScroll()
    pagingAnchor = anchor
    pendingPaging = anchor
    void Promise.allSettled([
      thread.hasMore()
        ? thread.fetchOlder()
        : canRequestWhatsAppOlder()
          ? requestWhatsAppHistory().then(() =>
              thread.hasMore() ? thread.fetchOlder() : undefined
            )
          : canRequestDesktopDiscordOlder()
            ? (() => {
                const oldestId = thread.messages()[0]?.messageId?.trim() || ""
                return oldestId
                  ? requestDesktopDiscordHistory(oldestId)
                  : undefined
              })()
            : undefined,
      props.hasOlderPrivateMessages
        ? props.onLoadOlderPrivateMessages?.()
        : undefined,
    ])
      .then((results) => {
        const failed = results.find((result) => result.status === "rejected")
        if (failed?.status === "rejected") throw failed.reason
      })
      .catch((error) => {
        if (
          isRequestCancelledError(error) ||
          props.session.id !== anchor.sessionID ||
          pendingPaging !== anchor
        )
          return
        olderLoadFailed = true
        olderFailureAt = Date.now()
        notifyError(error, t, {
          operation: t(msg("Couldn't load older messages")),
          where: "Connected chat history",
          onRetry: () => {
            if (props.session.id !== anchor.sessionID) return
            olderLoadFailed = false
            loadOlder(true)
          },
          // Scrolling loads these pages; only a pressed retry asks for one.
          background: !retried,
        })
      })
      .finally(() => {
        requestAnimationFrame(() => {
          if (pendingPaging !== anchor) return
          if (pagingAnchor === anchor) holdPagingPosition()
          pagingAnchor = null
          pendingPaging = null
          rememberReaderAnchor()
          refreshScrollControl()
        })
      })
  }

  const maybeLoadOlder = (el: HTMLElement | undefined): void => {
    if (
      !el ||
      el !== scrollRef ||
      anchorRestorePending ||
      Date.now() > olderIntentUntil ||
      el.scrollTop > el.clientHeight * 2
    )
      return
    loadOlder()
  }

  const [refreshingGroupMe, setRefreshingGroupMe] = createSignal(false)
  const refreshGroupMe = () => {
    if (refreshingGroupMe()) return
    setRefreshingGroupMe(true)
    void thread
      .refresh()
      .catch((error) =>
        notifyError(error, t, {
          operation: t(msg("Couldn't load messages")),
          where: "Connected chat history",
        })
      )
      .finally(() => setRefreshingGroupMe(false))
  }

  // -------------------------------------------------------------- composer

  const localSupportsAttachments = () =>
    !local() ||
    platform() === "discord" ||
    (platform() === "googlemessages" &&
      localSelection()?.conversation?.pairingMethod !== "web" &&
      localChannels().googlemessages?.status?.pairingMethod !== "web")

  /** Stages files for the next message sent to the connector thread. */
  const attachFiles = (incoming: readonly File[]): void => {
    if (!localSupportsAttachments()) {
      toast.error("Local chats currently send text only")
      return
    }
    if (editing()) {
      if (incoming.length)
        toast.error(t(msg("Finish editing before attaching files.")))
      return
    }
    // Newly staged File objects belong to the user, even during re-attachment.
    // Keep the retry identity separately: submit's full content fingerprint
    // still reuses it when these bytes match the unconfirmed operation.
    bumpComposerRevision()
    if (incoming.length === 0) return
    if (!composer().enabled) {
      toast.error(composer().hint)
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
    const isLocalDiscord = local() && platform() === "discord"
    const isLocalGoogleMessages = local() && platform() === "googlemessages"
    const selection = addConnectorFiles(
      files(),
      named,
      isLocalDiscord
        ? {
            maxFiles: MAX_DISCORD_ATTACHMENTS,
            maxBytes: MAX_DISCORD_TOTAL_BYTES,
            maxFileBytes: MAX_DISCORD_ATTACHMENT_BYTES,
          }
        : isLocalGoogleMessages
          ? {
              maxFiles: MAX_GOOGLE_MESSAGES_ATTACHMENTS,
              maxBytes: MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
              maxFileBytes: MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
            }
          : {
              maxFiles: CONNECTOR_SEND_MAX_FILES,
              maxBytes: CONNECTOR_SEND_MAX_BYTES,
            }
    )
    setFiles(selection.files)
    const capturedKey = composerDraft.scopeKey()
    const principal = user()
    // Hash once per File, off the input handler's synchronous path. The same
    // digest is used by restored references and the send's retry fingerprint.
    void Promise.all(selection.files.map(digestFile))
      .then(() => {
        if (
          disposed ||
          user() !== principal ||
          capturedKey !== composerDraft.scopeKey() ||
          !selection.files.some((file) => files().includes(file))
        )
          return
        setFileIdentityRevision((current) => current + 1)
        flush()
        persistDraft(draft())
      })
      .catch(() => {
        /* submit reports a preparation failure and allows retry */
      })
    if (selection.rejection)
      toast.error(connectorFileRejectionMessage(selection, t))
  }

  const removeFile = (index: number): void => {
    bumpComposerRevision()
    const removed = files()[index]
    const capturedKey = composerDraft.scopeKey()
    const principal = user()
    const candidates = restoredAttachments().filter(
      (ref) =>
        !!ref.sha256 &&
        !!removed &&
        ref.name === removed.name &&
        ref.size === removed.size &&
        ref.type === removed.type
    )
    setFiles((current) => current.filter((_, position) => position !== index))
    if (removed && candidates.length)
      void digestFile(removed)
        .then((hash) => {
          if (
            disposed ||
            user() !== principal ||
            capturedKey !== composerDraft.scopeKey()
          )
            return
          setRestoredAttachments((refs) =>
            refs.filter(
              (ref) => !candidates.includes(ref) || ref.sha256 !== hash
            )
          )
          flush()
          persistDraft(draft())
        })
        .catch(() => {
          /* unproven references stay available to reattach */
        })
    fieldRef?.focus()
  }

  /** Why attaching is unavailable right now, or "" when it is fine. */
  const attachDisabledReason = (): string => {
    if (!localSupportsAttachments())
      return "Local chats currently send text only"
    if (editing()) return t(msg("Editing your message"))
    if (!composer().enabled) return composer().hint
    return thread.isSending() ? t(msg("Sending…")) : ""
  }

  const pendingEditDraft = createMemo(() => {
    const saved = editorDraft.hydration()
    return !editing() && saved?.meta?.editingMessageId ? saved : null
  })
  const [editClock, setEditClock] = createSignal(Date.now())
  createEffect(
    () => {
      const target = editing()
      const found = target
        ? thread
            .messages()
            .find((message) => message.messageId === target.messageId)
        : undefined
      return {
        target,
        canonical: found ? snapshot(found) : undefined,
        provider: platform(),
        threadKind:
          props.session.metadata?.connectorThreadKind ??
          props.session.metadata?.threadKind,
      }
    },
    ({ target, canonical, provider, threadKind }) => {
      if (!target) return
      // A newly loaded provider row supersedes the retained snapshot, including
      // its ownership and send time; never replace the user's edit text.
      if (
        canonical &&
        (canonical.messageId !== target.messageId ||
          canonical.id !== target.id ||
          canonical.isFromSelf !== target.isFromSelf ||
          canonical.sentAt !== target.sentAt ||
          canonical.text !== target.text)
      )
        setEditing(canonical)
      const current = canonical ?? target
      const now = Date.now()
      setEditClock(now)
      if (
        provider !== "groupme" ||
        !connectorMessageActions(current, provider, now, threadKind).canEdit
      )
        return
      const timer = window.setTimeout(
        () => setEditClock(Date.now()),
        Math.max(0, Date.parse(current.sentAt) + 15 * 60 * 1000 - now)
      )
      return () => window.clearTimeout(timer)
    }
  )
  const editAllowed = (now = editClock()): boolean => {
    const target = editing()
    if (!target) return false
    const canonical = thread
      .messages()
      .find((message) => message.messageId === target.messageId)
    return connectorMessageActions(
      canonical ?? target,
      platform(),
      now,
      props.session.metadata?.connectorThreadKind ??
        props.session.metadata?.threadKind
    ).canEdit
  }
  const canSubmit = (ignoreSending = false): boolean => {
    if (
      !composer().enabled ||
      (!ignoreSending && thread.isSending()) ||
      preparingSend() ||
      savingEdit()
    )
      return false
    // An edit must have text: saving an empty message would be a delete, and
    // deleting is a different, deliberate action.
    if (editing())
      return (
        editAllowed() && editText().trim().length > 0 && !groupMeEditTooLong()
      )
    if (pendingReattach().length > 0) return false
    if (platform() === "groupme" && groupMeParts() === null) return false
    if (files().length > 0 && !localSupportsAttachments()) return false
    return draft().trim().length > 0 || files().length > 0
  }

  const groupMeFeedbackID = createUniqueId()
  const groupMeEditTooLong = createMemo(
    () =>
      platform() === "groupme" &&
      !!editing() &&
      Array.from(editText().trim()).length > GROUPME_MESSAGE_CHARACTERS
  )
  const groupMeParts = createMemo(() => {
    if (platform() !== "groupme" || editing()) return []
    const text = draft().trim()
    return groupMeMessageParts(text, activeConnectorMentions(text, mentions()))
  })
  const groupMeFeedback = createMemo(() => {
    if (platform() !== "groupme") return ""
    if (groupMeEditTooLong())
      return t(msg("This edit is too long. Send it as a new message instead."))
    const parts = groupMeParts()
    if (parts === null)
      return t(
        msg(
          "This message is too long to send at once. Send a shorter selection."
        )
      )
    return parts.length > 1
      ? t(msg("Sends as {{count}} GroupMe messages"), {
          count: parts.length + (files().length > 0 ? 1 : 0),
        })
      : ""
  })
  const groupMeTextInvalid = () =>
    groupMeEditTooLong() ||
    (platform() === "groupme" && !editing() && groupMeParts() === null)

  // ------------------------------------------------------- message actions

  const jumpToMessage = (messageID: string): void => {
    // Jumping to an early reply legitimately lands at the top of the loaded
    // page; it must not read as an unconsented reset.
    declareIntentionalScroll()
    const row = scrollRef?.querySelector(
      `[data-message-id="${CSS.escape(messageID)}"]`
    )
    if (!row) return
    row.scrollIntoView({ block: "center", behavior: "smooth" })
    // A brief highlight is what makes the jump legible; without it the reader
    // has to work out which message just moved under them.
    row.classList.add("is-jump-target")
    setTimeout(() => row.classList.remove("is-jump-target"), 1600)
  }

  const beginReply = (message: ConnectorMessage): void => {
    if (foldsReplies() && !props.threadRootId) {
      props.onOpenReplyThread?.(connectorThreadRootId(message))
      return
    }
    if (editing()) cancelEdit()
    if (props.threadRootId) {
      fieldRef?.focus()
      return
    }
    bumpComposerRevision()
    setEditing(null)
    setReplyTo(snapshot(message))
    fieldRef?.focus()
  }

  const beginEdit = (message: ConnectorMessage): void => {
    bumpComposerRevision(false)
    setEditing(snapshot(message))
    setEditText(message.text)
    setEditIntent(undefined)
    editFlight = null
    setSavingEdit(false)
    setRecording(false)
    flush()
    persistEditText(message.text)
    requestAnimationFrame(() => {
      fieldRef?.focus()
      fieldRef?.setSelectionRange(message.text.length, message.text.length)
      if (fieldRef) autoGrow(fieldRef)
    })
  }

  const cancelEdit = (): void => {
    editorDraft.discard()
    setEditing(null)
    setEditText("")
    setEditIntent(undefined)
    editFlight = null
    setSavingEdit(false)
    queueMicrotask(() => {
      if (!disposed && fieldRef) autoGrow(fieldRef)
    })
  }

  const copyMessage = (message: ConnectorMessage): Promise<boolean> =>
    copyTextToClipboard(message.text).then((copied) => {
      if (copied) toast.success(t(msg("Message copied")))
      else toast.error(t(msg("Couldn't copy the message")))
      return copied
    })

  const [groupMeRequest, setGroupMeRequest] =
    createSignal<GroupMeToolRequest | null>(null)
  const groupMeToolsAvailable = () =>
    platform() === "groupme" &&
    (
      props.session.metadata?.connectorThreadKind ||
      props.session.metadata?.threadKind ||
      ""
    )
      .trim()
      .toLowerCase() !== "dm" &&
    !props.privateMode
  const openGroupMeTool = (
    request: GroupMeRichReference | { kind: "pin"; id: string }
  ) => {
    const uid = user()?.uid
    if (!uid || props.privateMode) return
    setGroupMeRequest({
      ...request,
      sessionId: props.session.id,
      uid,
      accountVersion: accountScopedStateVersion(),
    })
  }
  const messageActions: MessageRowActions = {
    provider: () => props.session.metadata?.provider,
    threadKind: () =>
      props.session.metadata?.connectorThreadKind ||
      props.session.metadata?.threadKind,
    repliesInThread: foldsReplies,
    onReply: beginReply,
    onReact: (message, emoji) =>
      thread.react(
        message.messageId,
        emoji,
        connectorReactionMode(platform(), message.messageId)
      ),
    onCopy: copyMessage,
    onEdit: beginEdit,
    onDelete: (message, forEveryone) =>
      thread.remove(message.messageId, forEveryone),
    get onPin() {
      if (groupMeToolsAvailable() && composer().enabled) {
        return (message: ConnectorMessage) =>
          openGroupMeTool({ kind: "pin", id: message.messageId })
      }
      if (
        local() &&
        platform() === "discord" &&
        composer().enabled &&
        localBridge()?.channelPin
      ) {
        return (message: ConnectorMessage) => {
          const selected = localSelection()
          const accountId = resolveConversationAccountId(
            "discord",
            selected?.conversation
          )
          if (!selected?.conversation || !accountId) {
            toast.error(t(msg("Couldn't pin this message")))
            return
          }
          const rawId = extractLocalMessageId(
            "discord",
            selected.conversation.id,
            message.messageId,
            selected.conversation.accountId
          )
          void localBridge()
            .channelPin?.(
              "discord",
              selected.conversation.id,
              rawId,
              true,
              accountId,
              selected.conversation.guildId
            )
            .then(
              () => toast.success(t(msg("Message pinned"))),
              () => toast.error(t(msg("Couldn't pin this message")))
            )
        }
      }
      return undefined
    },
    get onStartThread() {
      if (
        local() &&
        platform() === "discord" &&
        composer().enabled &&
        props.onStartLocalThread &&
        localSelection()?.conversation?.guildId &&
        localSelection()?.conversation?.kind !== "thread"
      ) {
        return (message: ConnectorMessage) =>
          props.onStartLocalThread?.(message)
      }
      return undefined
    },
    get onOpenGroupMe() {
      return groupMeToolsAvailable() ? openGroupMeTool : undefined
    },
    reactionOptions: thread.reactionOptions,
  }

  // ------------------------------------------------------------- @mentions

  // A clock for the "waiting for a bot" line: it only needs to tick when that
  // line is due to expire, so it is re-armed to that moment, not polled.
  const [replyClock, setReplyClock] = createSignal(Date.now())
  // The participant list says which senders are bots. It loads for the
  // mention picker, and also right after the user writes, so the thread can
  // tell that it is waiting on a bot (FB-116). Personal Telegram DMs
  // use their mirrored roster for the bot badge regardless of the AI label.
  const userJustWrote = createMemo(
    () => replyWaitDeadline(thread.messages()) > replyClock()
  )
  const participants = useConnectorParticipants(
    () => (local() ? null : props.session.id),
    () => mentionsRequested() || userJustWrote() || !!telegramDM()
  )
  const [localDiscordMembers, setLocalDiscordMembers] = createSignal<
    ConnectorParticipant[]
  >([])

  /** The @mention token the caret sits in, when the composer can mention. */
  const activeMention = createMemo(() => {
    if (!composer().enabled || editing()) return null
    return connectorMentionQuery(draft(), mentionCaret())
  })

  let lastMentionConvId = ""
  createEffect(
    () => ({
      isLocalDiscord: local() && platform() === "discord",
      query: activeMention()?.query ?? null,
      conv: localSelection()?.conversation,
    }),
    ({ isLocalDiscord, query, conv }) => {
      if (
        !isLocalDiscord ||
        query === null ||
        !conv ||
        !localBridge()?.channelMembers
      ) {
        lastMentionConvId = ""
        setLocalDiscordMembers([])
        return
      }
      if (conv.id !== lastMentionConvId) {
        lastMentionConvId = conv.id
        setLocalDiscordMembers([])
      }
      let cancelled = false
      const memberAccountId =
        resolveConversationAccountId("discord", conv) || undefined
      void localBridge()
        .channelMembers?.(
          "discord",
          conv.id,
          conv.guildId,
          query,
          25,
          memberAccountId
        )
        .then((rows) => {
          if (cancelled || !Array.isArray(rows)) return
          setLocalDiscordMembers(
            rows
              .filter((r) => !!r.id)
              .map((r) => ({
                id: r.id!,
                name: r.displayName || r.handle || r.id!,
                username: r.handle || "",
                isSelf: r.isSelf === true,
                isBot: r.isBot === true,
              }))
          )
        })
        .catch(() => {})
      return () => {
        cancelled = true
      }
    }
  )

  const mentionMatches = createMemo(() => {
    const active = activeMention()
    if (!active) return []
    void props.session.id // the participants key
    if (local() && platform() === "discord") {
      const byId = new Map<string, ConnectorParticipant>()
      for (const m of localDiscordMembers()) byId.set(m.id, m)
      const conv = localSelection()?.conversation
      for (const p of conv?.participants ?? []) {
        if (p.id && !byId.has(p.id)) {
          byId.set(p.id, {
            id: p.id,
            name: p.displayName || p.handle || p.id,
            username: p.handle || "",
            isSelf: p.isSelf === true,
            isBot: p.isBot === true,
          })
        }
      }
      const knownBotIds = new Set<string>()
      for (const row of localChannels().discord?.rows ?? []) {
        for (const p of row.participants ?? []) {
          if (p.id && p.isBot) knownBotIds.add(p.id)
        }
      }
      for (const msg of thread.messages()) {
        if (msg.senderId && !byId.has(msg.senderId)) {
          byId.set(msg.senderId, {
            id: msg.senderId,
            name: msg.senderName || msg.senderId,
            username: "",
            isSelf: msg.isFromSelf === true,
            isBot: knownBotIds.has(msg.senderId),
          })
        }
      }
      return filterConnectorParticipants([...byId.values()], active.query)
    }
    const people = participants.isSuccess
      ? (untrackedQueryData(participants) ?? [])
      : []
    return filterConnectorParticipants(people, active.query)
  })

  const requestMentions = (): void => {
    if (
      !composer().enabled ||
      editing() ||
      mentionsRequested() ||
      (platform() === "groupme" && !groupMeToolsAvailable())
    )
      return
    setMentionsRequested(true)
  }

  const mentionLoading = createMemo(
    () =>
      !local() &&
      activeMention() !== null &&
      mentionsRequested() &&
      participants.isFetching
  )

  const completeMention = (participant: ConnectorParticipant): void => {
    const active = activeMention()
    if (!active) return
    bumpComposerRevision()
    const revision = composerRevision()
    const currentDraft = draft()
    const inserted = applyConnectorMention(currentDraft, active, participant)
    const nextMentions = [
      ...activeConnectorMentions(currentDraft, mentions()),
      inserted.mention,
    ]
    // Update mentions, caret, and draft together before persisting once so the
    // picker closes synchronously (blocking double-click/Enter re-entry) and
    // draft storage never sees a half-updated save carrying stale mentions.
    setMentions(nextMentions)
    setMentionCaret(inserted.caret)
    setMentionHighlight(0)
    setDraftSignal(inserted.draft)
    persistDraft(inserted.draft, nextMentions)
    requestAnimationFrame(() => {
      if (!fieldRef || composerRevision() !== revision) return
      fieldRef.focus()
      fieldRef.setSelectionRange(inserted.caret, inserted.caret)
      autoGrow(fieldRef)
    })
  }

  /** Arrow/Enter/Escape while the mention picker is open. Returns handled. */
  const handleMentionKey = (event: KeyboardEvent): boolean => {
    const matches = mentionMatches()
    if (matches.length === 0) return false
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        setMentionHighlight((index) => (index + 1) % matches.length)
        return true
      case "ArrowUp":
        event.preventDefault()
        setMentionHighlight(
          (index) => (index - 1 + matches.length) % matches.length
        )
        return true
      case "Enter":
      case "Tab": {
        // Enter completes the mention instead of sending: the user is
        // mid-word, and sending here would post a half-typed name.
        event.preventDefault()
        const picked = matches[mentionHighlight()] ?? matches[0]
        if (picked) completeMention(picked)
        return true
      }
      case "Escape":
        event.preventDefault()
        // Dismiss by moving the caret out of the token's reach.
        setMentionCaret(-1)
        return true
      default:
        return false
    }
  }

  // Enter while the previous send is still in flight: the composer is
  // already empty and inviting the next message, so hold this one and send
  // it, in order, once that send settles. A failure cancels it (the failed
  // message comes back into this same box), as does leaving the thread.
  createEffect(
    () => thread.isSending(),
    (sending) => {
      if (sending || queuedSend === null) return
      // A macrotask: the send's own success/failure handling runs first.
      setTimeout(() => {
        if (disposed || queuedSend === null || thread.isSending()) return
        const queuedAt = queuedSend
        queuedSend = null
        // Only what was in the box at that Enter: any edit since (more text,
        // a file, a reply, editing a message) bumped the revision, and the
        // composer then waits for an explicit send.
        if (editing() || composerRevision() !== queuedAt) return
        if (failedSendActionId()) return
        void submit()
      }, 0)
    }
  )

  const submit = async (): Promise<void> => {
    if (props.privateMode) return
    if (!editing() && thread.isSending() && canSubmit(true)) {
      queuedSend = composerRevision()
      return
    }
    if (!canSubmit()) return
    queuedSend = null
    const text = (editing() ? editText() : draft()).trim()
    const target = editing()
    if (target) {
      // An edit is not a send: it rewrites a message that already exists,
      // and carries no attachments or reply target. Its local intent identity
      // ensures a receipt cannot retire a newer edit draft.
      if (!text || !editAllowed(Date.now())) return
      const scope = editorDraft.scope()
      const principal = user()
      if (!scope || !principal) return
      const captured = { ...scope }
      const capturedKey = editorDraft.scopeKey()
      const payload = JSON.stringify([target.messageId, text])
      const actionId =
        editIntent()?.payload === payload
          ? editIntent()!.actionId
          : crypto.randomUUID()
      setEditIntent({ actionId, payload })
      flush()
      persistEditText(editText())
      flush()
      if (platform() === "groupme" && !editorDraft.isDurable()) {
        toast.error(
          t(
            msg(
              "Your changes couldn't be saved on this device. Try again before submitting."
            )
          )
        )
        return
      }
      const flight = {}
      editFlight = flight
      setSavingEdit(true)
      try {
        const message = await thread.edit(target.messageId, text, actionId)
        if (!message || message.messageId !== target.messageId) return
        // Record the captured receipt even after an account change. The draft
        // hook fences its mirror/network writes against the active principal.
        editorDraft.discardSent(captured, actionId)
        if (
          captured.uid !== user()?.uid ||
          captured.accountVersion !== accountScopedStateVersion()
        )
          return
        if (
          !disposed &&
          editFlight === flight &&
          editorDraft.scopeKey() === capturedKey &&
          captured.uid === user()?.uid &&
          captured.accountVersion === accountScopedStateVersion() &&
          editIntent()?.actionId === actionId
        ) {
          setEditing(null)
          setEditText("")
          setEditIntent(undefined)
          queueMicrotask(() => {
            if (!disposed && fieldRef) autoGrow(fieldRef)
          })
        }
      } catch {
        // The hook reports the error. Keep the editor text and its original
        // draft so an explicit retry or cancel remains possible.
      } finally {
        if (!disposed && editFlight === flight) {
          editFlight = null
          setSavingEdit(false)
        }
      }
      return
    }
    const attached = files()
    // An attachment-only message is a real message; only a wholly empty
    // composer is a no-op.
    if (!text && attached.length === 0) return
    const parent = replyTo()
    const replyToMessageId = replyTargetId()
    const sentMentions = activeConnectorMentions(text, mentions())
    const capturedScope = composerDraft.scope()
    if (!capturedScope) return
    const scope = { ...capturedScope }
    const revision = composerRevision()
    let filePayload: unknown[] = []
    if (attached.length) {
      setPreparingSend(true)
      try {
        filePayload = await Promise.all(
          attached.map(async (file) => {
            return [file.name, file.type, file.size, await digestFile(file)]
          })
        )
      } catch (error) {
        notifyError(error, t, {
          operation: t(msg("Couldn't prepare attachments")),
          where: "Connected chat composer",
        })
        return
      } finally {
        setPreparingSend(false)
      }
      if (
        props.privateMode ||
        !composer().enabled ||
        revision !== composerRevision() ||
        replyToMessageId !== replyTargetId() ||
        scope.uid !== activeDraftUid() ||
        scope.accountVersion !== accountScopedStateVersion() ||
        scope.agentID !== composerOwnerID()
      )
        return
    }
    const payload = JSON.stringify([
      text,
      replyToMessageId,
      sentMentions,
      filePayload,
    ])
    const retry = sendIntent() ?? retryIntent()
    const actionId =
      retry?.payload === payload ? retry.actionId : crypto.randomUUID()
    setSendIntent({ actionId, payload })
    setRetryIntent({ actionId, payload })
    flush()
    // Persist synchronously BEFORE dispatch: a reload during the request is an
    // uncertain delivery, and must keep the same operation ID too.
    persistDraft(draft())
    flush()
    if (platform() === "groupme" && !composerDraft.isDurable()) {
      toast.error(
        t(
          msg(
            "Your changes couldn't be saved on this device. Try again before submitting."
          )
        )
      )
      return
    }
    // A newer send supersedes the previous capture; its late receipt can no
    // longer reach the cleanup, so retire its merge record here.
    const sendSessionID = props.session.id
    const superseded = sentDrafts.get(sendSessionID)
    if (superseded) mergedFailedSends.delete(superseded.actionId)
    sentDrafts.set(sendSessionID, {
      scope,
      actionId,
      principal: user(),
      sent: {
        sessionID: sendSessionID,
        actionId,
        text,
        files: [...attached],
        replyToMessageId,
        mentions: [...sentMentions],
      },
      replyTo: parent ? snapshot(parent) : null,
    })
    thread.send(text, {
      files: attached,
      retryActionId: actionId,
      replyToMessageId,
      mentions: sentMentions,
    })
    // The optimistic bubble now shows the message, so the box empties at
    // once, like every chat app. Waiting for the provider's receipt left the
    // old text in place, and anything typed meanwhile invalidated the send
    // and was appended to it. Only the VISIBLE composer is cleared here
    // (`setDraftSignal`, no persist): the stored record keeps the in-flight
    // text and its action id, so a reload before the receipt still recovers
    // it, and a failure puts it back (`restoreThreadDraftAfterSendError`).
    // `sendIntent` stays set: the empty composer still belongs to this send
    // until the user types.
    setDraftSignal("")
    setFiles([])
    setReplyTo(null)
    pendingReplyToMessageId = ""
    setMentions([])
    setMentionCaret(0)
    // The message has landed, so the typing status must go with it — otherwise
    // the recipient sees "typing…" hanging under a message already sent.
    cancelTyping()
    if (fieldRef) fieldRef.style.height = ""
    setPinned(true)
    // Sending puts the reader back at the newest message on purpose, so any
    // remembered mid-history anchor is stale.
    rememberConnectorScrollAnchor(readerKey(), null)
    anchorRestorePending = false
    // Media settles late; hold the bottom while it does.
    followSendUntil = Date.now() + SEND_FOLLOW_MS
    requestAnimationFrame(scrollToBottom)
  }

  /** Who is typing on the other end of this thread. */
  const typingLabel = createMemo(() =>
    connectorTypingLabel(connectorTypingFor(props.session.id))
  )

  const botIds = createMemo(() => {
    const ids = new Set<string>()
    if (local()) {
      for (const row of localChannels().discord?.rows ?? []) {
        for (const p of row.participants ?? []) {
          if (p.id && p.isBot) ids.add(p.id)
        }
      }
      return ids
    }
    // Local Discord reads the desktop channel roster above instead.
    const people = participants.isSuccess
      ? (untrackedQueryData(participants) ?? [])
      : []
    for (const person of people) if (person.isBot) ids.add(person.id)
    return ids
  })
  const replyProgress = createMemo(() =>
    connectorReplyProgress({
      typingLabel: typingLabel(),
      dittoReplying: !!props.dittoReplying,
      // A private turn draws its own pending row through the main feed's
      // MessageRow once it has a pending id; do not show a second line.
      dittoRowVisible: !!props.privatePendingMessageId,
      messages: thread.messages(),
      botIds: botIds(),
      now: replyClock(),
    })
  )
  // End the wait on time, whether or not a bot was ever identified, so the
  // participant lookup it enabled turns off with it.
  createEffect(
    () => (userJustWrote() ? replyWaitDeadline(thread.messages()) : 0),
    (until) => {
      if (!until) return
      const timer = setTimeout(
        () => setReplyClock(Date.now()),
        Math.max(0, until - Date.now()) + 50
      )
      return () => clearTimeout(timer)
    }
  )
  // A message the user sends restarts the wait from now.
  createEffect(
    () => thread.messages().length,
    () => {
      setReplyClock(Date.now())
    }
  )
  const replyProgressLabel = createMemo(() => {
    const progress = replyProgress()
    if (!progress) return ""
    switch (progress.kind) {
      case "typing":
        return progress.label
      case "ditto":
        return t(msg("Ditto is replying…"))
      case "bot":
        return progress.name
          ? t(msg("Waiting for {{name}} to reply…"), { name: progress.name })
          : t(msg("Waiting for a reply…"))
    }
  })

  const autoGrow = (el: HTMLTextAreaElement): void => {
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }

  const composerPlaceholder = () =>
    props.threadRootId
      ? t(msg("Reply in thread"))
      : connectorComposerPlaceholder(chatLabel())
  // Opening a thread is usually to answer it. Not on touch, where focus would
  // raise the keyboard over the replies.
  onSettled(() => {
    if (
      untrack(() => props.threadRootId) &&
      window.matchMedia?.("(hover: hover) and (pointer: fine)").matches
    )
      fieldRef?.focus({ preventScroll: true })
  })

  const DestinationToggle = () => (
    <Show
      when={!local() && !props.privateMode && !props.externalDestinationToggle}
    >
      <ConnectorDestinationToggle
        session={props.session}
        threadDisabled={!composer().enabled}
        threadHint={composer().hint}
        onDitto={props.onOpenDittoChat}
      />
    </Show>
  )

  // A factory: call it here, under the surface's owner, so the floating Live
  // orb measures this composer and lifts above Send (DITTO-1356, FB-3).
  const dockObstacleRef = liveDockObstacleRef()

  return (
    <section
      class={["connector-chat relative", { "is-thread": !!props.threadRootId }]}
      aria-label={
        props.threadRootId
          ? t(msg("Thread"))
          : t(msg("Connected chat conversation"))
      }
      data-testid={props.threadRootId ? "connector-thread" : "connector-chat"}
      data-conversation-layout={compactConversation() ? "channel" : "bubble"}
    >
      <Show when={props.threadRootId}>
        <header class="connector-thread-header">
          <div class="connector-thread-titles">
            <h2>{t(msg("Thread"))}</h2>
            <span>{chatLabel()}</span>
          </div>
          <button
            type="button"
            class="connector-thread-close"
            aria-label={t(msg("Close thread"))}
            onClick={() => props.onCloseReplyThread?.()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
      </Show>
      <Show when={cloudDiscordDisplay()}>
        {(display) => (
          <header
            class="ditto-discord-channel-bar"
            data-testid="cloud-discord-channel-bar"
          >
            <div class="ditto-discord-channel-meta">
              <Show
                when={display().isDirect}
                fallback={
                  <span class="ditto-discord-channel-hash" aria-hidden="true">
                    {discordChannelPrefix(display().threadKind) || "#"}
                  </span>
                }
              >
                <Show
                  when={display().avatarUrl}
                  fallback={
                    <span
                      class="ditto-discord-avatar-fallback"
                      aria-hidden="true"
                    >
                      {discordServerInitials(display().title)}
                    </span>
                  }
                >
                  {(url) => (
                    <img
                      class="ditto-discord-avatar"
                      src={url()}
                      alt=""
                      loading="lazy"
                    />
                  )}
                </Show>
              </Show>
              <div class="ditto-discord-channel-titles">
                <div class="ditto-discord-channel-name-row">
                  <strong>{display().title}</strong>
                  <Show when={display().guildName}>
                    <span class="ditto-discord-guild-pill">
                      <Show when={display().guildAvatarUrl}>
                        {(url) => (
                          <img
                            class="ditto-discord-guild-pill-icon"
                            src={url()}
                            alt=""
                          />
                        )}
                      </Show>
                      <span>{display().guildName}</span>
                    </span>
                  </Show>
                  <Show when={display().parentName}>
                    <span class="ditto-discord-guild-pill">
                      in #{display().parentName}
                    </span>
                  </Show>
                  <Show when={display().accountLabel}>
                    <span class="ditto-discord-account-pill">
                      {display().accountLabel}
                    </span>
                  </Show>
                </div>
                <Show when={display().topic}>
                  <p class="ditto-discord-topic" title={display().topic}>
                    {display().topic}
                  </p>
                </Show>
              </div>
            </div>
            <Show when={cloudDiscordSyncTone()}>
              {(sync) => (
                <div class="ditto-discord-channel-actions">
                  <span
                    class="ditto-discord-sync-pill"
                    role="status"
                    data-testid="cloud-discord-sync-pill"
                    data-sync-tone={sync().tone}
                  >
                    <span
                      class={[
                        "ditto-discord-sync-dot",
                        sync().tone === "online" ? "is-online" : "is-offline",
                      ]}
                      aria-hidden="true"
                    />
                    <span>{sync().label}</span>
                  </span>
                  <button
                    type="button"
                    disabled={desktopDiscordHydrate() === "loading"}
                    onClick={() => void requestDesktopDiscordHistory("")}
                    aria-label={t(msg("Refresh Discord messages"))}
                  >
                    {desktopDiscordHydrate() === "loading"
                      ? t(msg("Refreshing…"))
                      : t(msg("Refresh"))}
                  </button>
                </div>
              )}
            </Show>
          </header>
        )}
      </Show>
      <Show when={groupMeToolsAvailable()}>
        <GroupMeConversationTools
          sessionId={props.session.id}
          canWrite={composer().enabled}
          request={groupMeRequest()}
          onRequestHandled={() => setGroupMeRequest(null)}
          renderMedia={(attachment) => (
            <ConnectorAttachmentView attachment={attachment} />
          )}
          onJumpToMessage={(messageId) => jumpToMessage(messageId)}
          canJumpToMessage={(messageId) =>
            thread.messages().some((message) => message.messageId === messageId)
          }
        />
      </Show>
      {/* Jump to latest floats over the transcript (not the composer deck),
          so the composer's height never depends on scroll position. */}
      <Show when={props.privateMode && showJumpToLatest()}>
        <button
          type="button"
          class="chat-jump-latest connector-jump-latest"
          data-testid="chat-jump-to-latest"
          // Leaves the soft keyboard as it was: open stays open, hidden
          // stays hidden (see jumpLatestPress). Blurring on press would also
          // collapse the focused dock under the pointer before the click.
          onPointerDown={jumpLatestPress.onPointerDown}
          onMouseDown={jumpLatestPress.onMouseDown}
          onClick={(event) => {
            jumpToLatest()
            jumpLatestPress.release(event.currentTarget)
          }}
        >
          <ChevronDown size={16} aria-hidden="true" />
          <span>{t(msg("Jump to latest"))}</span>
        </button>
      </Show>
      <div
        ref={setScrollRef}
        class="connector-chat-scroll"
        onScroll={(event) => {
          const el = event.currentTarget
          const movingOlder = el.scrollTop < lastObservedScrollTop - 0.5
          lastObservedScrollTop = el.scrollTop
          if (gestureScrollPending || scrollbarDragging) followPagingGesture(el)
          gestureScrollPending = false
          refreshScrollControl()
          if (coldOpenFollow && !anchorRestorePending) {
            // A stable-height move away from the bottom is a deliberate
            // scrollIntoView/scrollTo target. It must remain visible even
            // without a preceding pointer or wheel event.
            if (
              el.scrollTop > TOP_RESET_TOLERANCE_PX &&
              el.scrollTop < lastFollowTop - 0.5 &&
              el.scrollHeight === lastFollowHeight &&
              el.clientHeight === lastFollowViewport
            ) {
              coldOpenFollow = false
              setPinned(isAtBottom(el))
              rememberReaderAnchor()
              return
            }
            setPinned(true)
            scrollToBottom()
            return
          }
          if (followingPrivateTurn || Date.now() < followSendUntil) {
            setPinned(true)
            requestAnimationFrame(scrollToBottom)
            return
          }
          if (recoverFromUnconsentedReset(el)) {
            setPinned(isAtBottom(el))
            return
          }
          setPinned(isAtBottom(el))
          rememberReaderAnchor()
          if (movingOlder) maybeLoadOlder(el)
        }}
        tabindex="0"
        aria-label={t(msg("Message history"))}
      >
        <Show
          when={
            local() &&
            (thread.isPending() ||
              thread.isError() ||
              thread.messages().length === 0)
          }
        >
          <div
            class="connector-history-status"
            role="status"
            aria-live="polite"
          >
            <p>
              {thread.isPending()
                ? "Loading local messages…"
                : thread.isError()
                  ? "Couldn’t load messages from this chat on this Mac. Check your connection and access to this conversation."
                  : "No messages are available in this local conversation."}
            </p>
            <Show when={!thread.isPending()}>
              <button type="button" onClick={() => void thread.refresh()}>
                Retry local messages
              </button>
            </Show>
          </div>
        </Show>
        <Show
          when={
            props.session.metadata?.provider?.toLowerCase() === "whatsapp" &&
            thread.messages().length > 0 &&
            whatsAppBackfill() === "error"
          }
        >
          <div class="connector-history-status" role="alert">
            <p>{whatsAppBackfillFailure()?.message}</p>
            <button type="button" onClick={() => void requestWhatsAppHistory()}>
              {t(msg("Try again"))}
            </button>
          </div>
        </Show>
        <Show
          when={
            props.session.metadata?.provider?.toLowerCase() === "whatsapp" &&
            !thread.isPending() &&
            thread.messages().length === 0
          }
        >
          <div
            class="connector-history-status"
            role="status"
            aria-live="polite"
          >
            <Show
              when={whatsAppBackfill() === "loading"}
              fallback={
                <p>
                  {whatsAppBackfill() === "error"
                    ? whatsAppBackfillFailure()?.syncing
                      ? whatsAppBackfillFailure()?.message
                      : "Couldn’t ask your WhatsApp phone for this chat’s history. Keep it online and try again."
                    : "This chat is listed by WhatsApp, but no messages have arrived. WhatsApp may not provide messages from before this connection. You can try again while your phone is online."}
                  <Show
                    when={
                      whatsAppBackfill() === "error" &&
                      whatsAppBackfillFailure()?.ref
                    }
                  >
                    {(ref) => (
                      <>
                        {" "}
                        <span class="connector-history-ref">
                          {t(msg("Reference: {{ref}}"), { ref: ref() })}
                        </span>
                      </>
                    )}
                  </Show>
                </p>
              }
            >
              <p>Importing available history from your WhatsApp phone…</p>
            </Show>
            <Show when={whatsAppBackfill() !== "loading"}>
              <button
                type="button"
                onClick={() => void requestWhatsAppHistory()}
              >
                Try importing history
              </button>
            </Show>
          </div>
        </Show>

        <Show
          when={
            isDesktopSyncedDiscord() &&
            !thread.isPending() &&
            thread.messages().length === 0
          }
        >
          <div
            class="connector-history-status"
            role="status"
            aria-live="polite"
          >
            <Show
              when={desktopDiscordHydrate() === "loading"}
              fallback={
                <p>
                  {desktopDiscordHydrate() === "offline"
                    ? t(
                        msg(
                          "Ditto Desktop is offline. Open Ditto Desktop to load this Discord chat’s history."
                        )
                      )
                    : desktopDiscordHydrate() === "error"
                      ? desktopDiscordHydrateError() ||
                        t(
                          msg(
                            "Couldn’t load this Discord chat from Ditto Desktop."
                          )
                        )
                      : t(msg("No messages in this Discord chat yet."))}
                </p>
              }
            >
              <p>
                {t(msg("Loading recent Discord messages from Ditto Desktop…"))}
              </p>
            </Show>
            <Show when={desktopDiscordHydrate() !== "loading"}>
              <button
                type="button"
                onClick={() => void requestDesktopDiscordHistory("")}
              >
                {desktopDiscordHydrate() === "done"
                  ? t(msg("Refresh from Ditto Desktop"))
                  : t(msg("Try again"))}
              </button>
            </Show>
          </div>
        </Show>

        <Show when={platform() === "groupme" && !thread.isPending()}>
          <div class="connector-history-status" role="status">
            <Show when={thread.messages().length === 0}>
              <p>
                {thread.isError() || groupMeLoadFailed()
                  ? t(msg("Couldn't load messages. Try again."))
                  : t(msg("This conversation has no saved messages yet."))}
              </p>
            </Show>
            <button
              type="button"
              disabled={refreshingGroupMe()}
              onClick={refreshGroupMe}
            >
              {refreshingGroupMe()
                ? t(msg("Loading…"))
                : thread.messages().length === 0
                  ? t(msg("Load messages"))
                  : t(msg("Refresh latest messages"))}
            </button>
          </div>
        </Show>
        <Show when={props.threadRootId && !threadRootLoaded()}>
          <p class="connector-history-status" role="status">
            {threadRootUnavailable()
              ? t(msg("Earlier messages in this thread aren't available here."))
              : t(msg("Loading earlier messages…"))}
          </p>
        </Show>
        <ol
          class="connector-transcript connector-chat-stream"
          data-platform={platform()}
          role="log"
          aria-label={`${providerLabel()} conversation in ${chatLabel()}`}
        >
          <For each={items()}>
            {(item) => (
              <li>
                <Show when={item.kind === "platform" ? item : null}>
                  {(item) => (
                    <>
                      <Show when={item().daySeparator}>
                        <div class="connector-day" role="separator">
                          {item().daySeparator}
                        </div>
                      </Show>
                      <PlatformMessageRow
                        labelledPeer={
                          labels.has(telegramDM())
                            ? telegramDM()?.peer
                            : undefined
                        }
                        item={item()}
                        platform={platform()}
                        compact={compactConversation()}
                        sentBy={sentBy(item().message)}
                        parent={connectorReplyParent(
                          thread.messages(),
                          item().message.replyToMessageId
                        )}
                        actions={messageActions}
                        onJumpToParent={jumpToMessage}
                        replyThread={replyThreadOf(item().message)}
                        replyThreadUnseen={unseenThreads().some(
                          (thread) =>
                            thread.rootId ===
                            connectorThreadRootId(item().message)
                        )}
                        onOpenReplyThread={props.onOpenReplyThread}
                        hideQuote={!!props.threadRootId}
                        scopeKey={`${user()?.uid ?? ""}\u0000${accountScopedStateVersion()}\u0000${props.session.id}`}
                        localDiscord={
                          local() &&
                          (platform() === "discord" ||
                            platform() === "googlemessages") &&
                          localSelection()?.conversation
                            ? {
                                service:
                                  platform() === "googlemessages"
                                    ? "googlemessages"
                                    : "discord",
                                accountId: resolveConversationAccountId(
                                  platform() === "googlemessages"
                                    ? "googlemessages"
                                    : "discord",
                                  localSelection()!.conversation
                                ),
                                channelId: localSelection()!.conversation!.id,
                                messageId: extractLocalMessageId(
                                  platform() === "googlemessages"
                                    ? "googlemessages"
                                    : "discord",
                                  localSelection()!.conversation!.id,
                                  item().message.messageId,
                                  localSelection()!.conversation!.accountId
                                ),
                              }
                            : undefined
                        }
                        refreshDiscordUrl={
                          isDesktopSyncedDiscord()
                            ? async (expiredUrl: string) => {
                                const res =
                                  await refreshDesktopDiscordAttachments(
                                    props.session.id,
                                    [expiredUrl],
                                    item().message.messageId
                                  )
                                if (res.err || !res.ok.desktopOnline)
                                  return null
                                return (
                                  res.ok.refreshedUrls.find(
                                    (entry) =>
                                      entry.original === expiredUrl &&
                                      entry.refreshed
                                  )?.refreshed ||
                                  res.ok.refreshedUrls[0]?.refreshed ||
                                  null
                                )
                              }
                            : undefined
                        }
                      />
                    </>
                  )}
                </Show>
                <Show when={item.kind === "private" ? item : null}>
                  {(privateItem) => (
                    <div
                      class="py-3 min-w-0"
                      data-testid="connector-private-pair"
                    >
                      <p class="text-xs text-muted-foreground mb-2">
                        {t(msg("Only you and Ditto"))}
                      </p>
                      {props.renderPrivateMessage?.(privateItem().memory)}
                    </div>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ol>
      </div>

      <Show when={unseenThreads()[0]}>
        {(newest) => (
          <button
            type="button"
            class="connector-new-replies"
            data-testid="new-thread-replies"
            onClick={() => props.onOpenReplyThread?.(newest().rootId)}
          >
            <MessageSquare size={14} aria-hidden="true" />
            {unseenThreads().length === 1
              ? t(msg("New replies in a thread"))
              : t(msg("New replies in {{count}} threads"), {
                  count: unseenThreads().length,
                })}
          </button>
        )}
      </Show>
      <Show when={!props.threadRootId && replyProgressLabel()}>
        {(label) => (
          <p
            class="connector-typing"
            role="status"
            aria-live="polite"
            data-testid="connector-typing"
            data-progress-kind={replyProgress()?.kind}
          >
            {/* Only Ditto is a Pixel: people and other bots keep the dots. */}
            <Show
              when={replyProgress()?.kind === "ditto"}
              fallback={<TypingDots />}
            >
              <PixelTyping activity="writing">
                <TypingDots />
              </PixelTyping>
            </Show>
            {label()}
          </p>
        )}
      </Show>
      <div
        ref={dockObstacleRef}
        class="connector-composer-dock"
        style={props.privateMode ? { display: "none" } : undefined}
      >
        <div
          class={["connector-composer", { "is-dropping": dragging() }]}
          data-platform={platform()}
          data-mode="thread"
          data-testid="connector-composer"
          data-composer-disabled={
            !props.privateMode && !composer().enabled ? "true" : undefined
          }
          onDragOver={(event) => {
            if (!composer().enabled) return
            if (!event.dataTransfer?.types.includes("Files")) return
            // Without this the browser navigates away to the dropped file.
            // Cancel dragover even on text-only local chats so onDrop can
            // surface the rejection toast instead of navigating.
            event.preventDefault()
            if (localSupportsAttachments()) setDragging(true)
          }}
          onDragLeave={(event) => {
            // Only the drag actually leaving the composer counts; moving between
            // its children fires dragleave too.
            if (event.currentTarget.contains(event.relatedTarget as Node))
              return
            setDragging(false)
          }}
          onDrop={(event) => {
            if (!event.dataTransfer?.files.length) return
            event.preventDefault()
            setDragging(false)
            attachFiles([...event.dataTransfer.files])
          }}
        >
          <div class="connector-composer-meta">
            <Show when={telegramDM()}>
              {(contact) => (
                <div class="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span class="break-all">
                    {t(msg("Sending as {{account}}"), {
                      account: contact().account,
                    })}{" "}
                    · {contact().peer}
                  </span>
                  <Show when={botIds().has(contact().peer)}>
                    <span>{t(msg("Telegram bot"))}</span>
                  </Show>
                  <button
                    type="button"
                    class="min-h-9 rounded-full px-2 font-medium text-foreground hover:bg-muted"
                    aria-pressed={labels.has(contact()) ? "true" : "false"}
                    disabled={labels.pending() || !labels.ready()}
                    title={t(
                      msg(
                        "This label syncs across your devices and grants no permissions."
                      )
                    )}
                    onClick={() => {
                      void labels
                        .save(contact(), !labels.has(contact()))
                        .catch(() =>
                          toast.error(
                            t(msg("Couldn’t save the AI agent label"))
                          )
                        )
                    }}
                  >
                    {labels.has(contact())
                      ? t(msg("Remove AI agent label"))
                      : contact().localOnly()
                        ? t(msg("Save AI agent label to account"))
                        : t(msg("Label as AI agent"))}
                  </button>
                  <Show when={!labels.has(contact()) && contact().localOnly()}>
                    <button
                      type="button"
                      class="min-h-9 underline"
                      onClick={() => contact().forgetLocal()}
                    >
                      {t(msg("Discard local label"))}
                    </button>
                  </Show>
                </div>
              )}
            </Show>
            <Show when={groupMeFeedback()}>
              <p
                id={groupMeFeedbackID}
                role="status"
                aria-live="polite"
                class={[
                  "connector-composer-hint",
                  { "text-destructive": groupMeTextInvalid() },
                ]}
              >
                {groupMeFeedback()}
              </p>
            </Show>
            <Show when={!composer().enabled}>
              <p class="connector-composer-hint" role="status">
                {composer().hint}
                <Show when={props.session.metadata?.provider}>
                  <button
                    ref={(element) => {
                      recoveryTrigger = element
                    }}
                    type="button"
                    class="inline-flex min-h-11 items-center rounded-full px-3 font-medium underline underline-offset-4"
                    onClick={() => setRecoveryOpen(true)}
                  >
                    {t(msg("Manage connection"))}
                  </button>
                </Show>
              </p>
            </Show>
            <Show when={threadSendDisclosure()}>
              {(disclosure) => (
                <div
                  class={[
                    "connector-composer-help",
                    {
                      "is-action-needed":
                        !props.privateMode && discordPermissionError(),
                    },
                  ]}
                  role={discordPermissionError() ? "status" : "note"}
                  data-testid="thread-send-disclosure"
                >
                  <span class="connector-composer-hint">
                    {discordPermissionError()
                      ? t(
                          msg(
                            "Ditto needs Manage Webhooks permission to send here."
                          )
                        )
                      : disclosure()}
                  </span>
                  <Show when={discordPermissionError() && discordInviteLink()}>
                    {(inviteURL) => (
                      <span class="connector-invite-actions">
                        <a
                          class="connector-invite-link"
                          href={inviteURL()}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <span>{t(msg("Invite or update bot"))}</span>
                          <ExternalLink size={13} aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          class="connector-invite-copy"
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
          </div>
          <Show when={pendingEditDraft()}>
            {(saved) => (
              <div
                role="status"
                data-testid="pending-edit-draft"
                class="px-3 py-2 text-sm"
              >
                <span>
                  {t(msg("Editing your message"))} · {t(msg("Loading…"))}
                </span>
                <p class="break-words">{saved().prompt}</p>
                <button
                  type="button"
                  class="min-h-11 underline"
                  onClick={cancelEdit}
                >
                  {t(msg("Cancel edit"))}
                </button>
              </div>
            )}
          </Show>
          <Show when={replyTo() || editing()}>
            {(_present) => (
              <div
                class="connector-compose-context"
                data-testid="composer-context"
              >
                <span class="connector-compose-context-icon" aria-hidden="true">
                  <Show when={editing()} fallback={<Reply size={14} />}>
                    <Check size={14} />
                  </Show>
                </span>
                <div class="connector-compose-context-body">
                  <span class="connector-compose-context-title">
                    <Show
                      when={editing()}
                      fallback={t(msg("Replying to {{name}}"), {
                        name: replyTo()?.isFromSelf
                          ? t(msg("yourself"))
                          : replyTo()?.senderName || chatLabel(),
                      })}
                    >
                      {t(msg("Editing your message"))}
                    </Show>
                  </span>
                  <span class="connector-compose-context-text">
                    {connectorQuotePreview(editing() ?? replyTo() ?? undefined)}
                  </span>
                </div>
                <button
                  type="button"
                  class="connector-compose-context-cancel"
                  onClick={() => {
                    bumpComposerRevision(!editing())
                    if (editing()) cancelEdit()
                    else setReplyTo(null)
                    fieldRef?.focus()
                  }}
                  aria-label={
                    editing() ? t(msg("Cancel edit")) : t(msg("Cancel reply"))
                  }
                  data-testid="composer-context-cancel"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </Show>
          {/* A restored draft brings back its text, its reply target and its
          mentions, but a `File` cannot survive a reload — so say which
          attachments have to be added again rather than dropping them
          silently. */}
          {/* A restored draft brings back its text, its reply target and its
          mentions, but a `File` cannot survive a reload — so say which
          attachments have to be added again rather than dropping them
          silently. Only what is STILL missing shows: a ref whose file is
          staged in the tray needs no re-attach, so an in-flight send or a
          re-staged file never reads as a lost draft. */}
          <Show when={editing() && !editorDraft.isDurable()}>
            <p role="status" class="px-3 text-sm text-muted-foreground">
              {t(
                msg(
                  "Your changes couldn't be saved on this device. Try again before submitting."
                )
              )}
            </p>
          </Show>
          <Show when={!editing() && pendingReattach().length > 0}>
            <div
              class="connector-draft-restored-note"
              role="status"
              data-testid="composer-restored-attachments"
            >
              <span class="connector-draft-restored-text">
                {t(
                  msg("Your unsent message was restored. Re-attach: {{names}}"),
                  {
                    names: pendingReattach()
                      .map((attachment) => attachment.name)
                      .join(", "),
                  }
                )}
              </span>
              <button
                type="button"
                class="connector-attach-remove"
                onClick={() => {
                  bumpComposerRevision()
                  setRestoredAttachments([])
                  flush()
                  persistDraft(draft())
                }}
                aria-label={t(msg("Dismiss"))}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          </Show>
          <Show
            when={
              !props.privateMode && recoveryActionId() && !thread.isSending()
            }
          >
            <div
              class="connector-draft-restored-note connector-send-recovery"
              role="status"
              data-testid="connector-send-recovery"
            >
              <span class="connector-draft-restored-text">
                {(() => {
                  const reason = failedSendReason()
                  const own =
                    reason && reason.actionId === recoveryActionId()
                      ? reason
                      : undefined
                  const copy = own?.expected
                    ? `${own.expected} ${t(msg("Your draft is still here."))}`
                    : t(msg("Send not confirmed. Your draft is still here."))
                  return own?.ref
                    ? `${copy} ${t(msg("Reference: {{ref}}"), { ref: own.ref })}`
                    : copy
                })()}
              </span>
              <button
                type="button"
                class="min-h-11 shrink-0 rounded-full border border-border bg-card px-3 text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
                onClick={submit}
                disabled={!composer().enabled}
              >
                {t(msg("Try again"))}
              </button>
            </div>
          </Show>
          <Show when={!editing() && files().length > 0}>
            <ul
              class="connector-attach-tray"
              aria-label={t(msg("Files to send"))}
              data-testid="composer-attachments"
            >
              <For each={files()}>
                {(file, index) => (
                  <li class="connector-attach-chip">
                    <ComposerFilePreview file={file} />
                    <span
                      class="connector-attach-name"
                      title={
                        formatAttachmentSize(file.size)
                          ? `${file.name} (${formatAttachmentSize(file.size)})`
                          : file.name
                      }
                    >
                      {file.name}
                    </span>
                    <button
                      ref={removesListItem}
                      type="button"
                      class="connector-attach-remove"
                      disabled={thread.isSending()}
                      onClick={() => removeFile(index())}
                      aria-label={t(msg("Remove {{name}}"), {
                        name: file.name,
                      })}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={mentionMatches().length === 0 && mentionLoading()}>
            <div
              class="connector-mention-picker connector-mention-loading"
              role="status"
              aria-live="polite"
              data-testid="mention-picker-loading"
            >
              {t(msg("Loading…"))}
            </div>
          </Show>
          <Show when={mentionMatches().length > 0}>
            <ul
              class="connector-mention-picker"
              role="listbox"
              aria-label={t(msg("Mention someone"))}
              data-testid="mention-picker"
            >
              <For each={mentionMatches()}>
                {(participant, index) => (
                  <li>
                    <button
                      type="button"
                      role="option"
                      aria-selected={
                        index() === mentionHighlight() ? "true" : "false"
                      }
                      class={[
                        "connector-mention-option",
                        {
                          "is-highlighted": index() === mentionHighlight(),
                        },
                      ]}
                      // Mousedown, not click: click fires after blur, and by
                      // then the caret has left the mention token.
                      onMouseDown={(event) => {
                        event.preventDefault()
                        completeMention(participant)
                      }}
                    >
                      <span>{participant.name}</span>
                      <Show when={participant.username}>
                        <span class="connector-mention-handle">
                          @{participant.username}
                        </span>
                      </Show>
                      <Show when={participant.isBot}>
                        <span class="connector-mention-tag">
                          {t(msg("bot"))}
                        </span>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show
            when={!recording()}
            fallback={
              <>
                <DestinationToggle />
                <InlineVoiceRecorder
                  onAttachAudio={(file) => {
                    setRecording(false)
                    attachFiles([file])
                  }}
                  onTranscribe={(text) => {
                    setRecording(false)
                    if (editing()) return
                    bumpComposerRevision()
                    // Transcription joins the draft rather than replacing it: the
                    // user may have typed half the question already.
                    setDraft((current) =>
                      current.trim() ? `${current.trimEnd()} ${text}` : text
                    )
                    fieldRef?.focus()
                  }}
                  onCancel={() => setRecording(false)}
                />
              </>
            }
          >
            <ComposerFrame class="connector-composer-row">
              {/* The same attach control the main composer uses. */}
              <ComposerAttachMenu
                trigger="plus"
                triggerClass="connector-composer-attach"
                triggerAriaLabel={t(msg("Add context or action"))}
                galleryVideo
                disabled={attachDisabledReason() !== ""}
                disabledReason={attachDisabledReason()}
                onCamera={camera.open}
                onFiles={(picked) => attachFiles(picked)}
              >
                <Show when={hasAudioInput()}>
                  <DropdownMenuItem
                    class="composer-menu-item"
                    disabled={attachDisabledReason() !== ""}
                    onSelect={() => setRecording(true)}
                    title={attachDisabledReason() || undefined}
                    data-testid="composer-record"
                  >
                    <BrandIcon name="mic" />
                    <span>{t(msg("Record a voice message"))}</span>
                  </DropdownMenuItem>
                </Show>
              </ComposerAttachMenu>
              {camera.surface()}
              <div
                class="connector-composer-fieldwrap"
                style={
                  groupMeTextInvalid()
                    ? { "border-color": "var(--destructive)" }
                    : undefined
                }
              >
                <DestinationToggle />
                <textarea
                  ref={setFieldRef}
                  class="connector-composer-field"
                  rows="1"
                  placeholder={composerPlaceholder()}
                  aria-label={composerPlaceholder()}
                  aria-invalid={groupMeTextInvalid() ? "true" : undefined}
                  aria-describedby={
                    groupMeFeedback() ? groupMeFeedbackID : undefined
                  }
                  value={editing() ? editText() : draft()}
                  onFocus={() => requestMentions()}
                  onInput={(event) => {
                    // The ONLY signal of user intent for the text. Bumped here
                    // rather than in setDraft, because the surface itself calls
                    // setDraft during a send's own cleanup and a send must be
                    // able to own its own completion.
                    bumpComposerRevision(!editing())
                    const next = event.currentTarget.value
                    if (editing()) {
                      setEditIntent(undefined)
                      setEditText(next)
                      flush()
                      persistEditText(next)
                      autoGrow(event.currentTarget)
                      return
                    }
                    setDraft(next)
                    // Typing is what the user is doing right now; an emptied
                    // composer means they stopped.
                    if (next.trim()) pingTyping()
                    else cancelTyping()
                    setMentionCaret(
                      event.currentTarget.selectionStart ?? next.length
                    )
                    setMentionHighlight(0)
                    // Warm on focus (above) or on "@" if input lands without
                    // a focus event (e.g. thread switch while focused).
                    if (next.includes("@")) requestMentions()
                    autoGrow(event.currentTarget)
                  }}
                  onClick={(event) =>
                    !editing() &&
                    setMentionCaret(event.currentTarget.selectionStart ?? 0)
                  }
                  onKeyUp={(event) =>
                    !editing() &&
                    setMentionCaret(event.currentTarget.selectionStart ?? 0)
                  }
                  onPaste={(event) => {
                    const directFiles = [...(event.clipboardData?.files ?? [])]
                    const pasted =
                      directFiles.length > 0
                        ? directFiles
                        : [...(event.clipboardData?.items ?? [])]
                            .filter((item) => item.kind === "file")
                            .map((item) => item.getAsFile())
                            .filter((file): file is File => file !== null)
                    if (pasted.length === 0) return
                    // A screenshot paste carries both an image file and (on some
                    // platforms) a junk text/html fallback. Take the files and stop
                    // the markup from landing in the draft.
                    event.preventDefault()
                    attachFiles(pasted)
                  }}
                  onKeyDown={(event) => {
                    // The mention picker owns the arrows, Enter, Tab and Escape
                    // while it is open: Enter must complete the name the user is
                    // typing, not post a message with half of it.
                    if (handleMentionKey(event)) return
                    if (event.key === "Escape" && (replyTo() || editing())) {
                      event.preventDefault()
                      bumpComposerRevision(!editing())
                      if (editing()) cancelEdit()
                      else setReplyTo(null)
                      return
                    }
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
                class="connector-composer-send"
                onClick={submit}
                disabled={!canSubmit()}
                aria-label={
                  editing() ? t(msg("Save edit")) : t(msg("Send message"))
                }
              >
                <Show
                  when={thread.isSending() || savingEdit()}
                  fallback={
                    <Show when={editing()} fallback={<BrandIcon name="send" />}>
                      <Check size={18} aria-hidden="true" />
                    </Show>
                  }
                >
                  <Loader2 size={18} class="animate-spin" aria-hidden="true" />
                </Show>
              </button>
            </ComposerFrame>
          </Show>
        </div>
      </div>
      <Show when={recoveryOpen()}>
        <ConnectorRecoveryDialog
          provider={props.session.metadata?.provider ?? ""}
          providerLabel={providerLabel()}
          onClose={closeRecovery}
        />
      </Show>
    </section>
  )
}

export default ConnectorChatSurface

function TypingDots() {
  return (
    <span class="connector-typing-dots" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  )
}
