import type { ReportHandler } from "@/hooks/usePairFeedback"
import type { MessageContext } from "@/types/messageContext"
import type { MentionChain, RespondingAgent } from "@/api/LLM"
import { agentSaveSourceLabel, isDittoNotice } from "@/lib/memory-utils"
import { openChatScope } from "@/lib/pendingMessageDeletes"
import { Bot, ChevronRight, Pencil } from "@/components/shell/AppIcons"
import { BrandIcon } from "@/components/shell/Brand"
import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  merge,
  onCleanup,
  Show,
  useContext,
} from "solid-js"
import { toast } from "@/lib/toast"
import type { ContentV2 } from "@/api/getMemories"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent } from "@/components/ui/card"
import { conversationModel } from "@/components/shell/conversationContextData"
import { AppMark } from "@/components/shell/Brand"
import ActivitySummary from "@/components/shell/ActivitySummary"
import { DEFAULT_USER_AVATAR, DITTO_AVATAR } from "@/constants"

import { useComposeContext } from "@/contexts/ComposeContext"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { msg, T, useT, Var } from "@/i18n"
import { hasAndroidExplicitContentSafety } from "@/lib/androidModeration"
import { copyTextToClipboard } from "@/lib/clipboard"
import { type FeedSummary, fetchFullPartText } from "@/api/conversationFeed"
import { engagement } from "@/lib/engagement"
import {
  HapticPattern,
  triggerGestureHaptic,
  triggerHaptic,
} from "@/lib/haptics"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { formatChatTimestamp } from "@/lib/time"
import { cn } from "@/lib/utils"
import { messageTokenUsage } from "@/lib/messageTokenUsage"
import { type AutoDecision, useOptionalQueryClient } from "@/lib/autoDecision"
import {
  activeChatProgress,
  initialAppConnectedProgress,
  isChatProgressSuppressed,
} from "@/lib/chatProgress"
import AgentMessageLabel from "./AgentMessageLabel"
import RecalledMemories from "./RecalledMemories"
import ReplyStartLine from "./ReplyStartLine"
import ReplyPixel, { createPixelPlace } from "@/components/pixel3d/ReplyPixel"
import { selectableReply } from "@/components/pixel3d/selectedReply"
import { createWaiting, WaitingContext } from "@/components/pixel3d/waiting"
import MarkdownRenderer from "../MarkdownRenderer"
import ConnectorTranscript from "./ConnectorTranscript"
import "./ConnectorTranscript.css"
import {
  parseConnectorSource,
  parseTranscriptHeader,
  type TranscriptMessage,
} from "@/lib/connectorTranscript"
import MessageActions from "./MessageActions"
import MessageActionSheet from "./MessageActionSheet"
import { useMessageContextMenu } from "./useMessageContextMenu"
import InferenceTurnHeader from "./InferenceTurnHeader"
import MessagePartsRenderer, { isGenUIPart } from "./MessagePartsRenderer"
import type { SaveAsWorkflowSource } from "./SaveAsWorkflowButton"
import { assistantResponsePresentation } from "@/lib/assistantResponsePresentation"
import "./ChatResponsePresentation.css"
import { type GenUIProvenance, genUIProvenanceFor } from "@/lib/genUIProvenance"
import {
  genUICardTitleForUI,
  reviveGenUICard,
} from "@/components/shell/genUIDeckIndex"
import {
  type InferenceContext,
  isStructuredKind,
  prettyJSON,
} from "@/lib/inferenceTrace"
import SenderTag, {
  senderHue,
  type SenderIdentity,
  senderInitials,
} from "./SenderTag"
import VoiceAgentMessageLabel from "./VoiceAgentMessageLabel"
import { isVoiceAgentMessage } from "@/lib/voiceAgentMessage"
import { useThinkingAgentName } from "./thinkingAgentContext"
import MessageReplyQuote from "./MessageReplyQuote"
import {
  formatMessageReplyPreview,
  isReplyablePairId,
  type MessageReplyRole,
  parseReplyMetadata,
} from "@/lib/messageReply"
import type { JSX } from "@solidjs/web"

/**
 * Phones, where a reply's actions live in a long-press sheet: narrow AND a
 * coarse (touch) pointer, so a narrow desktop window keeps its inline row.
 */
const PHONE_MEDIA_QUERY = "(max-width: 767px) and (pointer: coarse)"
/** Hold time before a press opens the sheet (Android's default is 400–500). */
const LONG_PRESS_MS = 500
/** Movement (px) that turns a press into a scroll or a selection. */
const LONG_PRESS_SLOP = 10
/** Controls inside a bubble that keep their own tap and never start a press. */
const LONG_PRESS_IGNORE =
  'a[href], button, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable="true"]'

/**
 * How an assistant reply is framed: a soft bubble in chat, or flat prose on
 * the rail where a transcript reads as one document (a Ditto Code task).
 */
export type AssistantFrame = "bubble" | "flat"

/**
 * Surfaces that host a transcript provide the frame for every reply under
 * them; ChatFeed provides "flat" while a Ditto Code task is on screen. A
 * row's own `assistantFrame` prop wins over the context.
 */
export const AssistantFrameContext = createContext<Accessor<AssistantFrame>>(
  () => "bubble"
)

interface ChatMessageProps {
  content?: string
  timestamp: number | Date
  isUser: boolean
  /** Server-owned delivery origin, separate from caller metadata/source. */
  messageContext?: MessageContext
  messageOrigin?: string
  /** Optional app-connection marker ("Connected Gmail · ...") for fallback scan progress. */
  appConnectedLabel?: string
  isOptimistic?: boolean
  /** Whether the reply is still arriving. Defaults to `isOptimistic`; a
   *  pending row the server already finished is optimistic (no durable id for
   *  its actions) but no longer streaming. */
  isStreaming?: boolean
  // Source identifies the origin (e.g. "realtime" for live mode summaries)
  source?: string
  /** Server-stamped MCP attribution, separate from the caller source label. */
  memoryMetadata?: Record<string, unknown>
  // Provenance detail for the source; for chat connectors this is the channel
  // or chat label, e.g. "#frontend".
  sourceContext?: string
  // Reading user's display name, used to right-align their own messages in an
  // ingested transcript. Optional — absent just means every bubble is incoming.
  ownerName?: string
  /** Decoded memory imports retain their sender/body boundaries and raw parts. */
  connectorMessages?: readonly TranscriptMessage[]
  connectorAttachments?: ContentV2[]
  // Action visibility control
  hideActions?: {
    delete?: boolean
    feedback?: boolean
  }
  /** Shown as a saved memory, not as a chat message: Delete says so. */
  isMemoryView?: boolean
  /** Stores a report itself, for replies that are never saved as a pair. */
  reportHandler?: ReportHandler
  /**
   * True only for the single latest user/assistant pair in the active thread
   * for the cost hint and the Edit action — editing an
   * older pair would desync the conversation, so it's restricted to the
   * most recent turn. Callers should also exclude a pair that is currently
   * streaming its assistant response.
   */
  isLatestMessagePair?: boolean
  /**
   * The newest reply in the chat. Pixel stands beside this one, and only this
   * one can still wait for an answer.
   */
  isLatestReply?: boolean
  /**
   * True when this "user" row was not typed by the user: a finalized
   * one-sided pair saved by an agent (MCP save_memory, passport import…).
   * Renders the provenance banner variant and suppresses Edit.
   */
  isAgentSaved?: boolean
  /**
   * Provenance of a turn recorded through an inference endpoint (parsed from
   * the pair's sourceContext). Renders the kind header, pretty JSON for
   * structured outputs, and the system-prompt disclosure.
   */
  inference?: InferenceContext | null
  /** Offer "Send to another agent" in the ⋯ menu (chat feed only). */
  canForwardToAgent?: boolean
  /**
   * How an assistant reply is framed. Chat surfaces give it a soft bubble
   * (`"bubble"`, the default); Ditto Code task transcripts pass `"flat"` so a
   * run's log reads as one continuous document on the rail.
   */
  assistantFrame?: AssistantFrame
  menuProps: {
    id: string
  }
  // Progressive image rendering (only for partial images during streaming)
  imagePartial?: string
  /**
   * What Auto chose for this streaming reply. While the reply starts it heads
   * the reply as Ditto tuning the request, then collapses away.
   */
  autoDecision?: AutoDecision
  // v2 content arrays (already presigned by backend)
  inputParts?: ContentV2[]
  outputParts?: ContentV2[]
  /** Live streaming tool call args signal (only present during streaming) */
  streamingArgs?: Accessor<Map<string, string>>
  /** Native Android moderation-pending text. Never render this as readable text. */
  pendingModerationText?: string
  /** Feedback data from conversations endpoint */
  feedbackType?: "like" | "dislike"
  feedbackComment?: string
  /** Profile avatar URL resolved once by the chat feed for user messages. */
  userAvatarSrc?: string | null
  /**
   * Group-chat attribution for SHARED (company) graph feeds. Set by the feed
   * ONLY on user rows authored by ANOTHER member (never self, never Ditto);
   * when present the row shows a colored sender chip + initials avatar instead
   * of the viewer's own avatar.
   */
  senderTag?: SenderIdentity | null
  /** Author identity from the conversations feed; absent preserves legacy behavior. */
  authorUID?: string
  /** Signed-in actor used only to suppress peer edit/delete affordances. */
  actorUID?: string
  /** Concrete active graph ID captured for delete/edit operations. */
  kgID?: string
  /** Active thread/session ID for scoping live progress updates. */
  sessionId?: string
  /** Explicit owner/admin capability for the graph's owning company. */
  canModerate?: boolean
  /**
   * This surface renders Gen UI tool results (the chat feed passes it).
   * Not a rollout flag: gen_ui is retired.
   */
  genUIEnabled?: boolean
  /**
   * The saved turn a finalized assistant reply belongs to; offers "Save as
   * workflow" on its Details row when the turn used tools.
   */
  saveAsWorkflow?: SaveAsWorkflowSource
  /**
   * Rendered under the reply, inside the row's column (so it follows the
   * bubble's alignment on every layout): the end-of-turn workflow suggestion.
   */
  afterReply?: JSX.Element
  /**
   * Drawn in place of the reply's saved text (the "while you were away"
   * list). The sender line, with `note` beside the name, and the ⋯ menu stay.
   */
  answer?: { note: string; render: () => JSX.Element }
  /**
   * This turn came from the bounded v5 feed (DITTO-2802): its parts are only
   * those shown by default, and the summary says where to read the rest.
   */
  feed?: FeedSummary
  /** Server-resolved agent that produced this assistant reply (for @mentions). */
  respondingAgent?: RespondingAgent | null
  /** Bounded agent-to-agent mention chain metadata (for handoff / hop cap UI). */
  mentionChain?: MentionChain | null
  /** Whether the active surface allows starting a message reply (Main Ditto & agent chats). */
  canReplyToMessage?: boolean
  /** Resolved speaker label for metadata.replyTo when this user message is a reply. */
  replySpeakerLabel?: string
  /** Jump to the referenced original message in the transcript. */
  onJumpToReplyTarget?: (target: {
    pairID: string
    role: MessageReplyRole
  }) => void
}

export default function ChatMessage(rawProps: ChatMessageProps) {
  // SolidJS: Use mergeProps for defaults instead of destructuring
  const props = merge(
    {
      isOptimistic: false,
      hideActions: {},
    },
    rawProps
  )
  const isStreaming = () => props.isStreaming ?? props.isOptimistic
  const cards = createWaiting()

  // Memoize the user avatar so streamed assistant tokens do not force image work.
  const responseModel = createMemo(() => conversationModel(props.outputParts))
  const avatar = createMemo(() => props.userAvatarSrc ?? DEFAULT_USER_AVATAR)
  // Another member's user row in a shared-graph group chat (never self/Ditto —
  // the feed only sets senderTag for those rows, and we re-gate on isUser here).
  const senderIdentity = createMemo(() =>
    props.isUser ? (props.senderTag ?? null) : null
  )
  // Live Mode's Voice Agent sent this user message (ditto-app#3910). An MCP
  // exchange keeps its own label; the two never share a turn.
  const fromVoiceAgent = () =>
    !!props.isUser &&
    props.messageOrigin !== "mcp" &&
    isVoiceAgentMessage({ metadata: props.memoryMetadata })
  const t = useT()
  const assistantDisplayName = useThinkingAgentName()
  const { deleteMemory, confirmMemoryDeletion } = createMemoryDeletion()
  const compose = useComposeContext()
  const isWritable = useOptionalQueryClient()
    ? useSelectedKgWritable()
    : () => true
  const { openMessageContextMenu } = useMessageContextMenu()

  // A turn that finished just now has no feed address yet: it is in the open
  // chat.
  const chatID = () =>
    props.isMemoryView
      ? undefined
      : (props.feed?.session ?? openChatScope().agentID)

  const deletionOptions = () => ({
    kgID: props.kgID,
    kind:
      props.isMemoryView || props.isAgentSaved
        ? ("memory" as const)
        : ("message" as const),
    sessionID: chatID(),
  })

  const onDelete = () => {
    if (props.source === "onboarding") return
    triggerHaptic(HapticPattern.Light)
    // A message still saving is deleted too: the row goes now and its save is
    // cancelled (useMemoryDeletion → pendingMessageDeletes, ditto-app#4064).
    confirmMemoryDeletion(props.menuProps.id, deletionOptions())
  }

  const onDeleteDirect = deleteMemory
    ? () => {
        if (props.source === "onboarding") return
        void deleteMemory(props.menuProps.id, deletionOptions())
      }
    : undefined

  // Shared with the copy action below — collects the plain text for this
  // message from whichever representation is populated (v2 parts preferred,
  // legacy content as a fallback).
  const getMessageText = (): string => {
    if (props.inputParts && props.inputParts.length > 0) {
      return props.inputParts
        .filter((part) => part.type === "text")
        .map((part) => part.content)
        .join("")
    }
    if (props.outputParts && props.outputParts.length > 0) {
      return props.outputParts
        .filter((part) => part.type === "text")
        .map((part) => part.content)
        .join("")
    }
    return props.content ?? ""
  }

  // A bounded-feed turn's lazy reads go to this pair, at this revision.
  const feedAddress = createMemo(() =>
    props.feed
      ? {
          pairId: props.menuProps.id,
          graph: props.feed.graph,
          session: props.feed.session,
          revision: props.feed.revision,
        }
      : undefined
  )
  const feedFor = (side: "input" | "output") => {
    const address = feedAddress()
    return address && props.feed
      ? { address, summary: props.feed, side }
      : undefined
  }
  // Copy and Edit need every byte. A feed text over 16 KiB arrives cut
  // (`truncated`); read the rest first, on demand.
  const messageTextParts = () => {
    const side =
      props.inputParts && props.inputParts.length > 0
        ? ("input" as const)
        : ("output" as const)
    const parts =
      (side === "input" ? props.inputParts : props.outputParts)?.filter(
        (part) => part.type === "text"
      ) ?? []
    return { side, parts }
  }
  /** Whether Copy/Edit must read more than the feed sent. */
  const messageTextIsCut = () =>
    !!feedAddress() &&
    messageTextParts().parts.some((part) => part.truncated || part.deferred)
  const getFullMessageText = async (): Promise<string> => {
    const address = feedAddress()
    const { side, parts } = messageTextParts()
    if (!address || !messageTextIsCut()) return getMessageText()
    const texts = await Promise.all(
      parts.map((part) =>
        part.truncated || part.deferred
          ? fetchFullPartText(address, part, side)
          : Promise.resolve(part.content)
      )
    )
    return texts.join("")
  }

  // The whole text of a cut message, read when its actions menu opens (not on
  // render: nothing loads until someone asks for it). A new revision is a new
  // text, so the read is dropped and taken again on the next open.
  const [wholeText, setWholeText] = createSignal<string | undefined>()
  let wholeTextRead: Promise<void> | undefined
  createEffect(
    () => feedAddress()?.revision,
    () => {
      setWholeText(undefined)
      wholeTextRead = undefined
    }
  )
  const readWholeTextForActions = () => {
    if (!messageTextIsCut() || wholeTextRead) return
    const read = getFullMessageText().then(
      (text) => {
        if (wholeTextRead === read) setWholeText(text)
      },
      () => {
        if (wholeTextRead !== read) return
        // Cleared, so reopening the menu reads again.
        wholeTextRead = undefined
        toast.error(t(msg("Couldn't load the whole message.")))
      }
    )
    wholeTextRead = read
  }
  /** The message text the actions act on: the whole text, or none yet. */
  const actionText = () => (messageTextIsCut() ? wholeText() : getMessageText())

  const hasOnlyEditableText = createMemo(
    () =>
      getMessageText().trim().length > 0 &&
      (!props.inputParts ||
        props.inputParts.every((part) => part.type === "text"))
  )

  // Legacy rows have no authorUID and retain their historical controls. New
  // shared rows are mutable only by their author; the backend remains the
  // authority and may additionally permit company managers.
  const isAuthorOrLegacy = createMemo(
    () => !props.authorUID || props.authorUID === props.actorUID
  )
  const canDelete = createMemo(
    () => isAuthorOrLegacy() || props.canModerate === true
  )

  // Edit is only offered on the single latest plain-text user pair (see
  // isLatestMessagePair doc comment above) and never on an in-flight message.
  // Attachment-only/mixed messages stay immutable because deleting and
  // resending only their text would silently discard the original files.
  const canEdit = createMemo(
    () =>
      props.isUser &&
      !!props.isLatestMessagePair &&
      !props.isOptimistic &&
      !props.isAgentSaved &&
      hasOnlyEditableText() &&
      isAuthorOrLegacy()
  )

  // Enter a transactional composer state. The original pair remains untouched
  // until Submit, so Cancel has no server or cache side effects.
  const onEdit = () => {
    if (!canEdit()) return
    const begin = (text: string) => {
      if (props.kgID !== undefined) {
        compose.beginMessageEdit(props.menuProps.id, text, props.kgID)
      } else {
        compose.beginMessageEdit(props.menuProps.id, text)
      }
    }
    // Only a cut feed text waits on the network; everything else is at hand.
    if (!messageTextIsCut()) {
      begin(getMessageText())
      compose.focusMainInput()
      return
    }
    void getFullMessageText().then(
      (text) => {
        // The read can resolve after another edit began; an edit already open
        // is not this one's to take focus from.
        if (compose.editingMessage()) return
        begin(text)
        if (compose.editingMessage()?.pairID === props.menuProps.id)
          compose.focusMainInput()
      },
      () => toast.error(t(msg("Couldn't load the whole message to edit it.")))
    )
  }

  // Memoize hasContent: avoids re-evaluating array length checks on every
  // reactive read. For finalized messages this never changes; for the streaming
  // message it only flips from false→true once (when the first chunk arrives).
  const hasContent = createMemo(
    () =>
      props.content ||
      (!props.isUser &&
        isNativePlatform() &&
        getPlatformInfo().isAndroid &&
        props.pendingModerationText &&
        props.pendingModerationText.length > 0) ||
      (props.outputParts && props.outputParts.length > 0) ||
      (props.inputParts && props.inputParts.length > 0)
  )

  const isRealtimeSummary = () => props.source === "realtime" && !props.isUser
  // Slack/Telegram/Discord ingest a whole group of platform messages as one
  // pair. The assistant side is a transcript, so render it as bubbles rather
  // than as a single markdown blob.
  const connectorSource = createMemo(() =>
    props.isUser ? null : parseConnectorSource(props.source)
  )
  // The connectors write a synthetic user-side header, `[slack · #frontend ·
  // 2026-08-06 21:44]`. Presented as a channel chip rather than literal
  // bracket text — it is provenance, not something anyone said.
  const connectorHeader = createMemo(() => {
    if (!props.isUser || !parseConnectorSource(props.source)) return null
    const parts = props.inputParts
    if (parts && !parts.every((part) => part.type === "text")) return null
    return parseTranscriptHeader(getMessageText())
  })
  // Only take over rendering when the payload is purely text. A connector pair
  // that carries an image or tool part keeps the normal parts renderer.
  const connectorTranscript = createMemo(() => {
    const connector = connectorSource()
    if (!connector) return null
    if (props.connectorMessages) return connector
    const parts = props.outputParts
    if (parts && !parts.every((part) => part.type === "text")) return null
    return connector
  })
  const isArtifactEdit = () => props.source === "artifact_edit"
  const contextFrame = useContext(AssistantFrameContext)
  const assistantFrame = () => props.assistantFrame ?? contextFrame()
  const isOnboardingMessage = () =>
    props.source === "onboarding" && !props.isUser
  const isOnboardingCard = () =>
    isOnboardingMessage() &&
    Boolean(
      props.outputParts?.some(
        (part) =>
          part.type === "tool_result" &&
          part.toolCallResponse?.output.includes('"kind":"onboarding_setup"')
      )
    )
  const isAgentMemory = () => props.isUser && !!props.isAgentSaved
  // A saved memory sits in the prompt slot, but nobody typed it: it reads from
  // the incoming side, under its source's mark (DITTO-4349).
  const isOwnSide = () => props.isUser && !isAgentMemory()
  // Text from the message box. Agents and Ditto's own notices write Markdown.
  const isTyped = () =>
    isOwnSide() &&
    props.messageOrigin !== "mcp" &&
    !props.inference &&
    !fromVoiceAgent() &&
    !isDittoNotice({ source: props.source })
  // A connector transcript draws each message as its own bubble. Only the
  // reply's answer is bubbled (`.chat-answer-bubble`); its memories, Details
  // and cards sit unframed above it.
  const isAssistantBubble = () =>
    !props.isUser &&
    !connectorSource() &&
    assistantFrame() !== "flat" &&
    !isOnboardingCard() &&
    !isRealtimeSummary() &&
    !isArtifactEdit()
  // On a phone a reply bubble holds only its content: its actions move to a
  // sheet opened by a long press (DITTO-2635). Desktop keeps the inline row.
  const isNarrowScreen = useMediaQuery(PHONE_MEDIA_QUERY)
  // Two separate questions. The phone LAYOUT (no footer row in the bubble)
  // holds for the reply's whole life, including while it streams, so the
  // bubble never changes height when the reply settles; dropping the footer
  // at that moment shifted a just-lifted prompt in the column-reverse feed.
  // The SHEET is usable only once there is a settled reply to act on. A reply
  // without a bubble (finalized with no content) keeps its inline row.
  const usesPhoneLayout = () =>
    isNarrowScreen() &&
    isAssistantBubble() &&
    !isOnboardingMessage() &&
    !!(hasContent() || props.isOptimistic || showUnknownResponse())
  const usesActionSheet = () =>
    usesPhoneLayout() && !props.isOptimistic && !isStreaming()
  const [actionSheetOpen, setActionSheetOpen] = createSignal(false)
  // The report dialog lives in MessageActions, which only exists while the
  // sheet is open. A setter function would be treated as an updater, so the
  // opener is stored by returning it from one.
  const [reportOpener, setReportOpener] = createSignal<
    (() => void) | undefined
  >()
  const canReportResponse = () =>
    !props.isUser &&
    (!!rawProps.reportHandler ||
      (!rawProps.hideActions?.feedback && isWritable()))
  let press: { pointerId: number; x: number; y: number; timer: number } | null =
    null
  let swallowNextClick = false
  let swallowReset: number | undefined
  let sheetTrigger: HTMLButtonElement | undefined
  const changeSheetOpen = (open: boolean) => {
    setActionSheetOpen(open)
    if (open) return
    swallowNextClick = false
    const trigger = sheetTrigger
    sheetTrigger = undefined
    if (trigger) {
      scheduleRestoreFocusIfDropped(
        () => (actionSheetOpen() ? null : trigger),
        {
          preventScroll: true,
        }
      )
    }
  }
  const cancelPress = () => {
    if (!press) return
    clearTimeout(press.timer)
    press = null
  }
  onCleanup(cancelPress)
  const startPress = (event: PointerEvent) => {
    // A second finger is not a new press; leave the holding one alone.
    if (!event.isPrimary) return
    swallowNextClick = false
    cancelPress()
    if (!usesActionSheet() || props.isOptimistic) return
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return
    // Links, buttons and code-block copy keep their tap.
    if ((event.target as Element | null)?.closest(LONG_PRESS_IGNORE)) return
    const pointerId = event.pointerId
    press = {
      pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: window.setTimeout(() => {
        press = null
        // Only the lift of this finger; a click that lands elsewhere must not
        // leave the flag set for a later keyboard or assistive activation.
        swallowNextClick = true
        clearTimeout(swallowReset)
        swallowReset = window.setTimeout(
          () => (swallowNextClick = false),
          1_000
        )
        triggerGestureHaptic("menu-open")
        setActionSheetOpen(true)
      }, LONG_PRESS_MS),
    }
  }
  // Only the finger that started the press ends it.
  const endPress = (event: PointerEvent) => {
    if (press && press.pointerId === event.pointerId) cancelPress()
  }
  const movePress = (event: PointerEvent) => {
    if (!press || press.pointerId !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    // A finger that travels is scrolling or selecting, not holding.
    if (dx * dx + dy * dy > LONG_PRESS_SLOP * LONG_PRESS_SLOP) cancelPress()
  }
  const inference = () => props.inference ?? null
  // Structured-output assistant rows (title prompts, JSON tool calls) render
  // their payload as pretty-printed JSON instead of markdown prose.
  const structuredOutput = createMemo(() => {
    const ctx = inference()
    if (!ctx || props.isUser || !isStructuredKind(ctx.kind)) return null
    const text = (props.outputParts ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.content)
      .join("")
    return prettyJSON(text)
  })
  const agentMemorySourceLabel = () =>
    agentSaveSourceLabel(
      { metadata: props.memoryMetadata, source: props.source },
      t(msg("an agent"))
    )
  const isAndroidExplicitContentHidden = () =>
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    hasAndroidExplicitContentSafety(
      props.isUser ? props.inputParts : props.outputParts
    )
  // Text responses are rendered through MarkdownRenderer in every assistant
  // presentation path (plain messages, multipart responses, transcripts and
  // summaries). Deriving this capability from the reactive source avoids one
  // MutationObserver per message row while excluding image/tool-only replies.
  const hasCopyableRenderedMarkdown = createMemo(() => {
    if (props.isUser || isAndroidExplicitContentHidden()) return false
    const text =
      props.outputParts && props.outputParts.length > 0
        ? props.outputParts
            .filter((part) => part.type === "text")
            .map((part) => part.content)
            .join("")
        : (props.content ?? "")
    return text.trim().length > 0
  })
  const shouldShowPendingModerationSmoke = () =>
    !props.isUser &&
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    (props.pendingModerationText?.length ?? 0) > 0
  // A feed turn sends only what renders by default; its tool rounds arrive as
  // a summary behind Details. Without a summary, fall back to the hidden
  // count, as MessagePartsRenderer's Details row does.
  const feedHiddenToolResults = () => {
    const feed = props.feed
    if (props.isUser || !feed || feed.outputStats.hidden <= 0) return 0
    return feed.activity
      ? feed.activity.toolResultCount
      : feed.outputStats.hidden
  }
  const responsePresentation = createMemo(() =>
    assistantResponsePresentation({
      parts: props.outputParts,
      legacyText: props.content,
      // A completed optimistic row is still hydrating its durable copy, so
      // "No reply was saved" must wait for it.
      isStreaming: !!props.isOptimistic,
      isHiddenPart: (part) => !props.genUIEnabled && isGenUIPart(part),
      feedHiddenToolResults: feedHiddenToolResults(),
    })
  )
  const showUnknownResponse = () =>
    !props.isUser &&
    !connectorSource() &&
    !isOnboardingMessage() &&
    !isArtifactEdit() &&
    !isAndroidExplicitContentHidden() &&
    !shouldShowPendingModerationSmoke() &&
    responsePresentation().kind === "unknown" &&
    (props.outputParts?.length ?? 0) > 0
  const canReply = createMemo(
    () =>
      props.canReplyToMessage === true &&
      isWritable() &&
      !props.isOptimistic &&
      !isStreaming() &&
      isReplyablePairId(props.menuProps.id) &&
      !isOnboardingMessage() &&
      props.source !== "onboarding" &&
      !connectorSource() &&
      !isRealtimeSummary() &&
      !isArtifactEdit() &&
      !isAgentMemory() &&
      !isAndroidExplicitContentHidden() &&
      getMessageText().trim().length > 0
  )

  // ChatFeed supplies the thread's owning agent ID (activeAgentID() or
  // MAIN_SESSION_ID) via props.sessionId; respondingAgent is only populated on
  // @mention turns, so sessionId is the primary artifact owner for image recovery.
  const artifactOwnerAgentId = () =>
    props.sessionId ?? props.respondingAgent?.id

  const onReply = () => {
    if (!canReply()) return
    const startReply = (text: string) => {
      if (!canReply()) return
      const preview = formatMessageReplyPreview(text)
      if (!preview) return
      const author = props.isUser
        ? senderIdentity()?.label || t(msg("You"))
        : props.respondingAgent?.name || assistantDisplayName()
      compose.beginMessageReply?.({
        pairID: props.menuProps.id,
        role: props.isUser ? "user" : "assistant",
        preview,
        author,
        ...(props.isUser && props.authorUID
          ? { authorUID: props.authorUID }
          : {}),
      })
      compose.focusMainInput()
    }
    if (!messageTextIsCut()) {
      startReply(getMessageText())
      return
    }
    void getFullMessageText().then(
      (text) => startReply(text),
      () =>
        toast.error(t(msg("Couldn't load the whole message to reply to it.")))
    )
  }

  const replyQuote = createMemo(() =>
    props.isUser ? parseReplyMetadata(props.memoryMetadata) : null
  )

  const [summaryOpen, setSummaryOpen] = createSignal(false)
  const pendingModerationLines = createMemo(() => {
    const runeCount = Array.from(props.pendingModerationText ?? "").length
    if (runeCount <= 0) return []
    const lineCount = Math.min(12, Math.max(1, Math.ceil(runeCount / 52)))
    return Array.from({ length: lineCount }, (_, index) => {
      const widthPattern = [88, 76, 94, 68, 82, 58]
      if (index === lineCount - 1) {
        return Math.max(34, Math.min(86, 28 + (runeCount % 52) * 1.1))
      }
      return widthPattern[index % widthPattern.length]!
    })
  })

  // Which card this turn answered: the live-session record wins (it has the
  // freshest copy), then the durable a2ui echo the backend stamps on the
  // pair's first text part. An echo without display copy falls back to the
  // card's title from loaded history, then to a generic label.
  const pairProvenance = (): GenUIProvenance | undefined => {
    const recorded = genUIProvenanceFor(props.menuProps.id)
    if (recorded) return recorded
    const echoed = props.inputParts?.find((part) => part.a2ui)?.a2ui
    if (!echoed) return undefined
    return {
      uiId: echoed.uiId,
      cardTitle:
        echoed.cardTitle ||
        genUICardTitleForUI(echoed.uiId) ||
        "Answered a card",
      actionLabel: echoed.actionLabel ?? "",
    }
  }

  const usesCompactMessageMeta = () =>
    !parseConnectorSource(props.source) &&
    !senderIdentity() &&
    !props.isAgentSaved &&
    !props.inference &&
    !["realtime", "artifact_edit", "onboarding"].includes(props.source ?? "")

  // A reply that is still pending already renders its parts renderer (empty),
  // so its footer lives there from the first frame rather than moving in
  // when the first part arrives. The renderer only mounts with outputParts.
  const usesRendererFooter = () =>
    !props.isUser &&
    ((props.outputParts?.length ?? 0) > 0 ||
      (!!props.outputParts && !!props.isOptimistic)) &&
    !connectorTranscript() &&
    !structuredOutput() &&
    !isRealtimeSummary() &&
    !isArtifactEdit() &&
    (hasContent() || props.isOptimistic || showUnknownResponse())
  const usageInMenu = () => !!usesRendererFooter() && !isOnboardingMessage()
  const responseUsage = createMemo(() => messageTokenUsage(props.outputParts))
  // The agent has started on the reply: anything beyond the memories Ditto
  // recalled for it and its usage.
  const agentStarted = createMemo(() =>
    (props.outputParts ?? []).some(
      (part) => part.type !== "seed_memories" && part.type !== "token_usage"
    )
  )
  const liveProgress = () =>
    props.sessionId !== undefined && isStreaming() && isAssistantBubble()
      ? (activeChatProgress(props.sessionId, props.kgID) ??
        (isChatProgressSuppressed(props.sessionId, props.kgID)
          ? undefined
          : initialAppConnectedProgress(props.appConnectedLabel, t)))
      : undefined
  const hasAnswerText = createMemo(() =>
    (props.outputParts ?? []).some(
      (part) => part.type === "text" && !!part.content?.trim()
    )
  )
  // Leaving the phone layout unmounts the sheet without a close; forget it
  // was open (and any pending lift swallow) so returning does not reopen it
  // without a gesture or eat the next tap.
  createEffect(usesActionSheet, (uses) => {
    if (uses) return
    cancelPress()
    sheetTrigger = undefined
    setActionSheetOpen(false)
    swallowNextClick = false
    clearTimeout(swallowReset)
  })
  const copyMessage = async (): Promise<boolean> => {
    triggerHaptic(HapticPattern.Light)
    if (isAndroidExplicitContentHidden()) return false

    let textToCopy = getMessageText()
    if (messageTextIsCut()) {
      try {
        textToCopy = await getFullMessageText()
      } catch {
        toast.error(t(msg("Couldn't load the whole message to copy it.")))
        return false
      }
    }

    // Copy to clipboard - inline feedback handled by the caller.
    // copyTextToClipboard falls back to execCommand on mobile
    // WebViews where navigator.clipboard is unavailable (#1552).
    if (textToCopy) {
      const success = await copyTextToClipboard(textToCopy)
      if (!success) {
        toast.error(t(msg("Failed to copy to clipboard")))
      } else if (isModelReply()) {
        engagement.recordCopy(props.menuProps.id)
      }
      return success
    }
    return false
  }
  // Reading time for default-model experiments (src/lib/engagement.ts): a
  // finished reply with a saved id counts while it is on screen.
  // A reply a model wrote for this chat — not a connected chat's transcript,
  // an onboarding card or a live-mode summary.
  const isModelReply = () =>
    !props.isUser &&
    !connectorSource() &&
    !isOnboardingMessage() &&
    !isRealtimeSummary()
  const [rowElement, setRowElement] = createSignal<HTMLDivElement>()
  createEffect(
    () => ({
      el: rowElement(),
      pairId: props.menuProps.id,
      track: isModelReply() && !isStreaming(),
    }),
    ({ el, pairId, track }) => {
      if (!el || !track) return
      return engagement.observeReading(el, pairId)
    }
  )
  // Pixel stands beside the reply's name, or beside the buttons under the reply
  // while the name is out of view.
  const pixelPlace = createPixelPlace()
  const Pixel = (pixel: { underReply?: boolean }) => (
    <ReplyPixel
      onSlot={pixel.underReply ? undefined : pixelPlace.onSlot}
      away={pixelPlace.nameInView() === !!pixel.underReply}
      agentId={props.respondingAgent?.id}
      replyId={props.menuProps.id}
      latest={props.isLatestReply}
      graphId={props.kgID}
      sessionId={props.sessionId}
      streaming={isStreaming()}
      written={hasAnswerText()}
      progress={liveProgress()}
      waiting={!!props.isLatestReply && cards.waiting()}
    />
  )
  // In the phone's action sheet the sheet has its own Copy and Reply rows.
  const MessageUtility = (utility: { inSheet?: boolean; pixel?: boolean }) => (
    <div
      class={cn(
        "chat-message-meta mt-1.5 mb-1.5 flex items-center gap-2 w-full",
        isOwnSide() ? "flex-row-reverse" : "flex-row",
        usesCompactMessageMeta() && "is-compact-message-meta"
      )}
    >
      <Show when={utility.pixel}>
        <Pixel underReply />
      </Show>
      {/* Avatar. Other-author rows (shared-graph group chat) get colored
            initials — we don't have the author's photo, and showing the
            VIEWER's avatar on someone else's message would be wrong. */}
      <Show when={!connectorSource()}>
        <div
          class="shrink-0"
          role="img"
          aria-label={
            !props.isUser
              ? t(msg("Message from {{name}}"), {
                  name: props.respondingAgent?.name || assistantDisplayName(),
                })
              : isAgentMemory()
                ? isDittoNotice({ source: props.source })
                  ? t(msg("Notification from Ditto"))
                  : t(msg("Saved to memory by {{agent}}"), {
                      agent: agentMemorySourceLabel(),
                    })
                : senderIdentity()?.resolved
                  ? t(msg("Message from {{name}}"), {
                      name: senderIdentity()!.label,
                    })
                  : t(msg("User message"))
          }
        >
          <Show
            when={!isOwnSide()}
            fallback={
              <Avatar class="h-7 w-7 ring-1 ring-border shadow-sm shadow-surface">
                <Show when={!senderIdentity()}>
                  <Show when={!!props.userAvatarSrc}>
                    <AvatarImage
                      src={props.isUser ? avatar() : DITTO_AVATAR}
                      alt={
                        props.isUser
                          ? t(msg("User avatar"))
                          : t(msg("Ditto avatar"))
                      }
                      class="object-cover"
                      draggable={false}
                    />
                  </Show>
                </Show>
                <AvatarFallback
                  aria-hidden="true"
                  class={
                    senderIdentity() ? "sender-avatar-fallback" : undefined
                  }
                  style={
                    senderIdentity()
                      ? { "--sender-hue": senderHue(senderIdentity()!.uid) }
                      : undefined
                  }
                >
                  {senderIdentity()
                    ? senderInitials(senderIdentity()!)
                    : props.isUser
                      ? "U"
                      : "AI"}
                </AvatarFallback>
              </Avatar>
            }
          >
            <span class="message-glyph-avatar" aria-hidden="true">
              <Show when={isAgentMemory()} fallback={<AppMark size={20} />}>
                <Bot size={16} />
              </Show>
            </span>
          </Show>
        </div>
      </Show>

      {/* Unified flex container for both optimistic and non-optimistic states */}
      <div
        class={cn(
          // min-w-0 so this wrapper can shrink below its content width on a
          // narrow phone. Without it the automatic minimum size keeps the row
          // at full content width and the action rail overhangs the viewport.
          "chat-message-utility-content flex items-center gap-1.5 flex-1 min-w-0",
          isOwnSide() ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Group-chat sender chip — shared-graph rows from OTHER members only */}
        <Show when={senderIdentity()}>
          {(identity) => <SenderTag identity={identity()} />}
        </Show>
        {/* No `opacity-70` here. The row already renders in muted foreground;
              dimming muted text a second time took the timestamp to 3.9:1,
              under the 4.5:1 floor. Muted alone is the intended weight. */}
        <Show when={!usesCompactMessageMeta()}>
          <div class="chat-message-timestamp text-xs min-w-0 truncate">
            {formatChatTimestamp(props.timestamp)}
          </div>
        </Show>

        {/* A pending assistant reply renders no placeholder at all; the row
              stays empty until the first token arrives. */}
        <Show when={!(props.isOptimistic && !props.isUser)}>
          <Show when={!isOnboardingMessage()}>
            <MessageActions
              isUser={props.isUser}
              usage={usageInMenu() ? responseUsage() : undefined}
              // The phone sheet's rail is labelled icons; its More menu names
              // the model.
              showAutoModel={!utility.inSheet}
              timestampLabel={formatChatTimestamp(props.timestamp)}
              canCopy={
                !utility.inSheet &&
                !isAndroidExplicitContentHidden() &&
                getMessageText().trim().length > 0
              }
              canEvaluate={responsePresentation().hasVisibleOutput}
              compact={!props.isUser}
              compactUser={props.isUser && usesCompactMessageMeta()}
              menuOnlyDocumentAction={usesCompactMessageMeta()}
              modelLabel={
                !props.isUser && usesCompactMessageMeta()
                  ? (responseModel() ?? undefined)
                  : undefined
              }
              // These take the text as it is now. While a feed text is cut
              // they would act on a prefix, so they use the whole text, read
              // when the actions menu opens.
              canCopyUnformatted={
                hasCopyableRenderedMarkdown() && actionText() !== undefined
              }
              copyUnformattedSource={actionText() ?? ""}
              // Not in the memory window: the document would open behind it.
              saveResponseSource={
                !props.isMemoryView &&
                !connectorSource() &&
                hasCopyableRenderedMarkdown()
                  ? actionText()
                  : undefined
              }
              forwardSource={
                props.canForwardToAgent &&
                !connectorSource() &&
                !isAndroidExplicitContentHidden()
                  ? actionText()
                  : undefined
              }
              onMenuOpen={readWholeTextForActions}
              pairID={props.menuProps.id}
              sessionID={chatID()}
              tracksEngagement={isModelReply()}
              kgID={props.kgID}
              hideActions={props.hideActions}
              reportHandler={rawProps.reportHandler}
              isOptimistic={props.isOptimistic}
              initialFeedbackType={props.feedbackType}
              initialFeedbackComment={props.feedbackComment}
              onCopy={copyMessage}
              onDelete={onDelete}
              canDelete={canDelete()}
              canEdit={canEdit()}
              onEdit={onEdit}
              canReply={!utility.inSheet && canReply()}
              onReply={utility.inSheet ? undefined : onReply}
              reportInMenu={!utility.inSheet}
              onBindReport={(open) => {
                setReportOpener(() => open)
              }}
              onReportSubmitted={() => changeSheetOpen(false)}
            />
          </Show>
        </Show>
      </div>
    </div>
  )

  const row = () => (
    // Outer wrapper: stack messages vertically, align left/right
    <div
      ref={setRowElement}
      data-reply-pair-id={props.menuProps.id}
      data-reply-role={props.isUser ? "user" : "assistant"}
      class={[
        cn(
          "chat-message-row flex flex-col w-full min-w-0", // stack each message
          isOwnSide() ? "items-end" : "items-start" // shift row right/left via flex-col cross-axis
        ),
        {
          "is-user": props.isUser,
          "has-other-author": !!senderIdentity(),
          "has-compact-message-meta": usesCompactMessageMeta(),
          "is-assistant": !props.isUser,
          "is-assistant-bubble": isAssistantBubble(),
          "has-action-sheet": usesPhoneLayout(),
          // Only once the sheet can open does the press stop being a
          // native selection.
          "action-sheet-ready": usesActionSheet(),
          "is-agent-memory": isAgentMemory(),
          "is-agent-message": props.isUser && props.messageOrigin === "mcp",
          "is-voice-agent-message": fromVoiceAgent(),
          "is-onboarding-message": isOnboardingMessage(),
          "is-onboarding-card": isOnboardingCard(),
          "has-response-layout": !props.isUser && !connectorSource(),
        },
      ]}
    >
      {/* Chat bubble - render for content OR optimistic messages without content */}
      <Show when={hasContent() || props.isOptimistic || showUnknownResponse()}>
        <div
          class="chat-message-bubble min-w-0 max-w-[95%] pt-2 overflow-visible relative"
          onPointerDown={startPress}
          onPointerMove={movePress}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onPointerLeave={endPress}
          ref={(element: HTMLDivElement) => {
            // The finger that opened the sheet lifts as a click; drop it
            // before a link or button under it can act on it.
            element.addEventListener(
              "click",
              (event) => {
                if (!swallowNextClick) return
                swallowNextClick = false
                event.preventDefault()
                event.stopPropagation()
              },
              { capture: true }
            )
            if (!rawProps.isUser) {
              selectableReply(element, () => props.menuProps.id)
            }
          }}
          onContextMenu={(event: MouseEvent) => {
            // Android fires contextmenu for the same hold; the sheet owns it.
            // Links and controls keep their native menu.
            if (usesActionSheet()) {
              if ((event.target as Element | null)?.closest(LONG_PRESS_IGNORE))
                return
              event.preventDefault()
              return
            }
            if (props.source === "onboarding" || isOnboardingMessage()) return
            openMessageContextMenu(event, {
              pairID: props.menuProps.id,
              sessionID: chatID(),
              kgID: props.kgID,
              isUser: props.isUser,
              isOptimistic: props.isOptimistic,
              canCopy:
                !isAndroidExplicitContentHidden() &&
                getMessageText().trim().length > 0,
              canCopyUnformatted: hasCopyableRenderedMarkdown(),
              getPlainTextSource: () => actionText() ?? getFullMessageText(),
              canEdit: canEdit(),
              canReply: canReply(),
              canDelete: canDelete(),
              hideDelete: rawProps.hideActions?.delete,
              onCopy: copyMessage,
              onEdit,
              onReply,
              onDelete,
              onDeleteDirect,
              onBeforeOpen: readWholeTextForActions,
            })
          }}
        >
          <Show when={usesActionSheet() && !props.isOptimistic}>
            <button
              type="button"
              class="sr-only focus-visible:not-sr-only message-action-sheet-trigger"
              data-testid="message-action-sheet-trigger"
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !event.repeat) return
                if (!isComposingKey(event)) event.preventDefault()
              }}
              onClick={(event) => {
                sheetTrigger =
                  event.detail === 0 &&
                  document.activeElement === event.currentTarget
                    ? event.currentTarget
                    : undefined
                setActionSheetOpen(true)
              }}
            >
              <T>Message actions</T>
            </button>
          </Show>
          <Show
            when={
              props.isUser && props.messageOrigin === "mcp" && isArtifactEdit()
            }
          >
            <AgentMessageLabel messageContext={props.messageContext} />
          </Show>
          <Show
            when={isRealtimeSummary()}
            fallback={
              <Show
                when={isArtifactEdit()}
                fallback={
                  <Card
                    class={cn(
                      "chat-message-card min-w-0 max-w-full py-0",
                      // The quote sits right above the text it belongs to.
                      replyQuote() && "gap-0",
                      props.isUser
                        ? "bg-secondary text-secondary-foreground rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm"
                        : "bg-card text-card-foreground rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm",
                      isAgentMemory() &&
                        "bg-muted/40 border border-sky-200 dark:border-sky-900 text-foreground",
                      inference()?.kind === "auto_review" &&
                        "border border-amber-300/70 dark:border-amber-800",
                      inference() &&
                        isStructuredKind(inference()!.kind) &&
                        "border border-violet-300/70 dark:border-violet-800",
                      props.isOptimistic &&
                        "border border-dashed border-opacity-20"
                    )}
                  >
                    <Show when={props.isUser && props.messageOrigin === "mcp"}>
                      <AgentMessageLabel
                        messageContext={props.messageContext}
                      />
                    </Show>
                    <Show when={fromVoiceAgent()}>
                      <VoiceAgentMessageLabel />
                    </Show>
                    <Show when={replyQuote()}>
                      {(reply) => (
                        <div class="px-3 pt-2.5 pb-0! sm:px-4">
                          <MessageReplyQuote
                            reply={reply()}
                            speakerLabel={props.replySpeakerLabel}
                            onJump={props.onJumpToReplyTarget}
                          />
                        </div>
                      )}
                    </Show>
                    <Show when={isAgentMemory()}>
                      <div
                        class="flex items-center gap-2 px-3 pt-2.5 sm:px-4 -mb-1"
                        data-testid="agent-memory-banner"
                      >
                        <Bot
                          size={14}
                          class="shrink-0 text-sky-600 dark:text-sky-400"
                        />
                        <span class="text-xs font-medium text-sky-600 dark:text-sky-400">
                          <Show
                            when={isDittoNotice({ source: props.source })}
                            fallback={
                              <T>
                                Saved to memory by{" "}
                                <Var>{agentMemorySourceLabel()}</Var>
                              </T>
                            }
                          >
                            <T>Notification from Ditto</T>
                          </Show>
                        </span>
                      </div>
                    </Show>
                    <Show when={inference()}>
                      {(ctx) => (
                        <InferenceTurnHeader
                          context={ctx()}
                          showSystemPrompt={props.isUser}
                        />
                      )}
                    </Show>
                    <CardContent class="min-w-0 p-3 sm:p-4 relative">
                      {/* Message content with markdown rendering */}
                      <div
                        class={cn(
                          "prose dark:prose-invert min-w-0 max-w-none text-base",
                          props.isUser ? "chat-text-user" : "chat-text-agent"
                        )}
                      >
                        <Show when={showUnknownResponse()}>
                          <p
                            class="chat-response-unavailable"
                            data-testid="response-outcome-unknown"
                          >
                            <Show
                              when={responsePresentation().hasUnsupportedPart}
                              fallback={<T>No reply was saved.</T>}
                            >
                              <T>
                                This reply has content this version of Ditto
                                can't show.
                              </T>
                            </Show>
                          </p>
                        </Show>
                        {/* Render v2 parts if provided (images/files already presigned) */}
                        <Show when={props.inputParts && props.isUser}>
                          <Show
                            when={connectorHeader()}
                            fallback={
                              <MessagePartsRenderer
                                parts={props.inputParts!}
                                keyPrefix="in"
                                genUIEnabled={props.genUIEnabled}
                                kgID={props.kgID}
                                agentId={artifactOwnerAgentId()}
                                feed={feedFor("input")}
                                // A workflow's report holds its result.
                                keepsLiteralTags={isDittoNotice({
                                  source: props.source,
                                })}
                                typed={isTyped()}
                              />
                            }
                          >
                            {(header) => (
                              <span class="connector-header-chip">
                                <span class="connector-header-platform">
                                  {header().platform}
                                </span>
                                <Show when={header().channel}>
                                  <span class="connector-header-channel">
                                    {header().channel}
                                  </span>
                                </Show>
                                <Show when={header().timestamp}>
                                  <span class="connector-header-time">
                                    {header().timestamp}
                                  </span>
                                </Show>
                              </span>
                            )}
                          </Show>
                        </Show>
                        {/* A turn born from a Gen UI card says so, and the
                            chip walks back to that card (reviving it if it
                            was dismissed). In-memory provenance: present for
                            the live session; a backend echo on the pair is
                            the durable half. */}
                        <Show
                          when={props.isUser ? pairProvenance() : undefined}
                        >
                          {(provenance) => (
                            <button
                              type="button"
                              class="gen-ui-provenance"
                              data-gen-ui-provenance
                              title={t(msg("Open {{name}}"), {
                                name: provenance().cardTitle,
                              })}
                              onClick={() => reviveGenUICard(provenance().uiId)}
                            >
                              <BrandIcon
                                name="card-stack-check"
                                aria-hidden="true"
                              />
                              <span>{provenance().cardTitle}</span>
                              <Show when={provenance().actionLabel}>
                                <span>· {provenance().actionLabel}</span>
                              </Show>
                              <ChevronRight aria-hidden="true" />
                            </button>
                          )}
                        </Show>
                        <Show when={props.outputParts && !props.isUser}>
                          <Show
                            when={connectorTranscript()}
                            fallback={
                              <Show
                                when={structuredOutput()}
                                fallback={
                                  <MessagePartsRenderer
                                    parts={props.outputParts!}
                                    keyPrefix="out"
                                    streamingArgs={props.streamingArgs}
                                    genUIEnabled={props.genUIEnabled}
                                    kgID={props.kgID}
                                    agentId={artifactOwnerAgentId()}
                                    isMessageStreaming={isStreaming()}
                                    compactAssistant
                                    hideToolDetails={isAssistantBubble()}
                                    liveProgress={liveProgress()}
                                    answerBubble={isAssistantBubble()}
                                    answer={props.answer?.render}
                                    usageInMenu={usageInMenu()}
                                    saveAsWorkflow={props.saveAsWorkflow}
                                    feed={feedFor("output")}
                                    // Consumer main chat keeps the feed free of
                                    // developer routing/tool noise: clean sender
                                    // label + Memory Orb card, and clean typing
                                    // dots while working. Developer/code frames
                                    // keep ReplyStartLine and Details.
                                    header={
                                      <>
                                        <Show
                                          when={
                                            isAssistantBubble() ||
                                            !!props.respondingAgent?.name
                                          }
                                        >
                                          <div
                                            class="chat-assistant-who not-prose flex items-center gap-1.5"
                                            data-testid={
                                              props.respondingAgent?.name
                                                ? "responding-agent-attribution"
                                                : "chat-assistant-who"
                                            }
                                            data-responding-agent-id={
                                              props.respondingAgent?.id
                                            }
                                          >
                                            <Show when={isAssistantBubble()}>
                                              <Pixel />
                                            </Show>
                                            <span class="min-w-0 truncate">
                                              {props.respondingAgent?.name ||
                                                assistantDisplayName()}
                                            </span>
                                            <Show when={props.answer?.note}>
                                              <span class="font-normal text-muted-foreground">
                                                {props.answer?.note}
                                              </span>
                                            </Show>
                                            <Show
                                              when={
                                                props.mentionChain
                                                  ?.triggeredByAgentName
                                              }
                                            >
                                              {(by) => (
                                                <span class="min-w-0 truncate text-[11px] font-normal text-muted-foreground">
                                                  ·{" "}
                                                  <T>
                                                    mentioned by{" "}
                                                    <Var>{by()}</Var>
                                                  </T>
                                                </span>
                                              )}
                                            </Show>
                                          </div>
                                        </Show>
                                        <Show
                                          when={
                                            isStreaming() &&
                                            !isAssistantBubble()
                                          }
                                        >
                                          <ReplyStartLine
                                            decision={props.autoDecision}
                                            started={agentStarted()}
                                          />
                                        </Show>
                                        <RecalledMemories
                                          parts={props.outputParts}
                                          starting={!!isStreaming()}
                                          feedCount={
                                            props.feed?.seedMemoryCount
                                          }
                                          feedAddress={feedAddress()}
                                        />
                                      </>
                                    }
                                    footer={
                                      usesRendererFooter() &&
                                      !usesPhoneLayout() ? (
                                        <MessageUtility
                                          pixel={isAssistantBubble()}
                                        />
                                      ) : undefined
                                    }
                                  />
                                }
                              >
                                {(json) => (
                                  <pre
                                    class="not-prose overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-xs leading-relaxed"
                                    data-testid="structured-output-json"
                                  >
                                    {json()}
                                  </pre>
                                )}
                              </Show>
                            }
                          >
                            {(connector) => (
                              <>
                                <ConnectorTranscript
                                  content={getMessageText()}
                                  messages={props.connectorMessages}
                                  platform={connector().platform}
                                  channel={props.sourceContext}
                                  ownerName={props.ownerName}
                                />
                                <Show when={props.connectorAttachments?.length}>
                                  <MessagePartsRenderer
                                    parts={props.connectorAttachments!}
                                    keyPrefix="connector-attachments"
                                    kgID={props.kgID}
                                    agentId={artifactOwnerAgentId()}
                                  />
                                </Show>
                              </>
                            )}
                          </Show>
                        </Show>
                        <Show when={shouldShowPendingModerationSmoke()}>
                          <div
                            class="android-moderation-smoke"
                            aria-hidden="true"
                            data-testid="android-moderation-pending-smoke"
                          >
                            <For each={pendingModerationLines()}>
                              {(width) => (
                                <span
                                  class="android-moderation-smoke-line"
                                  style={{ width: `${width}%` }}
                                />
                              )}
                            </For>
                          </div>
                        </Show>

                        {/* Only render plain text content as fallback when no v2 parts exist.
                            This prevents double rendering: input/output parts already contain
                            the text content, so rendering content (derived from the same data
                            via getMemoryText) would duplicate it. */}
                        <Show
                          when={
                            !(
                              (props.inputParts &&
                                props.inputParts.length > 0 &&
                                props.isUser) ||
                              (props.outputParts &&
                                props.outputParts.length > 0 &&
                                !props.isUser)
                            )
                          }
                        >
                          <Show
                            when={connectorSource()}
                            fallback={
                              <MarkdownRenderer
                                math
                                linkPreviews
                                typed={isTyped()}
                                class={
                                  isAssistantBubble() && !!props.content?.trim()
                                    ? "chat-answer-bubble"
                                    : undefined
                                }
                              >
                                {props.content}
                              </MarkdownRenderer>
                            }
                          >
                            {(connector) => (
                              <ConnectorTranscript
                                content={getMessageText()}
                                messages={props.connectorMessages}
                                platform={connector().platform}
                                channel={props.sourceContext}
                                ownerName={props.ownerName}
                              />
                            )}
                          </Show>
                        </Show>
                      </div>
                    </CardContent>
                  </Card>
                }
              >
                {/* File edit bubble — neutral in the monochrome product shell. */}
                <div
                  class="bg-muted rounded-md border border-border"
                  data-chat-inline-card
                >
                  <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
                    <Pencil size={14} class="text-muted-foreground" />
                    <span class="text-xs font-medium text-muted-foreground">
                      {props.isUser ? (
                        <T>File edit request</T>
                      ) : (
                        <T>File edit response</T>
                      )}
                    </span>
                  </div>
                  <div
                    class={cn(
                      "prose dark:prose-invert max-w-none px-3 pb-3 text-foreground text-base",
                      props.isUser ? "chat-text-user" : "chat-text-agent"
                    )}
                  >
                    <Show
                      when={
                        props.inputParts &&
                        props.inputParts.length > 0 &&
                        props.isUser
                      }
                    >
                      <MessagePartsRenderer
                        parts={props.inputParts!}
                        keyPrefix="in"
                        genUIEnabled={props.genUIEnabled}
                        kgID={props.kgID}
                        agentId={artifactOwnerAgentId()}
                        typed={isTyped()}
                      />
                    </Show>
                    <Show
                      when={
                        props.outputParts &&
                        props.outputParts.length > 0 &&
                        !props.isUser
                      }
                    >
                      <MessagePartsRenderer
                        parts={props.outputParts!}
                        keyPrefix="out"
                        genUIEnabled={props.genUIEnabled}
                        kgID={props.kgID}
                        agentId={artifactOwnerAgentId()}
                        isMessageStreaming={isStreaming()}
                      />
                    </Show>
                    <Show
                      when={
                        !(
                          (props.inputParts &&
                            props.inputParts.length > 0 &&
                            props.isUser) ||
                          (props.outputParts &&
                            props.outputParts.length > 0 &&
                            !props.isUser)
                        )
                      }
                    >
                      <MarkdownRenderer math linkPreviews typed={isTyped()}>
                        {props.content}
                      </MarkdownRenderer>
                    </Show>
                  </div>
                </div>
              </Show>
            }
          >
            <ActivitySummary
              open={summaryOpen()}
              onOpenChange={setSummaryOpen}
              title={t(msg("Voice session summary"))}
              metadata={
                props.isOptimistic
                  ? t(msg("Finalizing"))
                  : t(msg("Session complete"))
              }
            >
              <div
                class={cn(
                  "prose dark:prose-invert max-w-none text-base",
                  props.isUser ? "chat-text-user" : "chat-text-agent"
                )}
              >
                <Show when={props.outputParts && props.outputParts.length > 0}>
                  <MessagePartsRenderer
                    parts={props.outputParts!}
                    keyPrefix="out"
                    genUIEnabled={props.genUIEnabled}
                    kgID={props.kgID}
                    agentId={artifactOwnerAgentId()}
                    isMessageStreaming={isStreaming()}
                    compactAssistant
                    header={
                      <RecalledMemories
                        parts={props.outputParts}
                        starting={!!isStreaming()}
                      />
                    }
                  />
                </Show>
                <Show
                  when={!(props.outputParts && props.outputParts.length > 0)}
                >
                  <MarkdownRenderer math linkPreviews>
                    {props.content}
                  </MarkdownRenderer>
                </Show>
              </div>
            </ActivitySummary>
          </Show>
        </div>
      </Show>

      <Show when={!usesRendererFooter() && !usesPhoneLayout()}>
        <MessageUtility />
      </Show>
      <Show when={usesActionSheet() && actionSheetOpen()}>
        <MessageActionSheet
          open={actionSheetOpen()}
          onOpenChange={changeSheetOpen}
          onCopy={copyMessage}
          canReply={canReply()}
          onReply={onReply}
          canReport={canReportResponse()}
          onReport={() => reportOpener()?.()}
          text={isAndroidExplicitContentHidden() ? "" : getMessageText()}
        >
          <MessageUtility inSheet />
        </MessageActionSheet>
      </Show>
      {props.afterReply}
    </div>
  )

  return <WaitingContext value={cards.join}>{row()}</WaitingContext>
}
