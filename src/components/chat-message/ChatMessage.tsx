import { Bot, ChevronDown, ChevronRight, Mic, Pencil } from "lucide-solid"
import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  mergeProps,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import type { ContentV2 } from "@/api/getMemories"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { DEFAULT_USER_AVATAR, DITTO_AVATAR } from "@/constants"

import { useComposeContext } from "@/contexts/ComposeContext"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { msg, T, useT, Var } from "@/i18n"
import { hasAndroidExplicitContentSafety } from "@/lib/androidModeration"
import { copyTextToClipboard } from "@/lib/clipboard"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { formatChatTimestamp } from "@/lib/time"
import { cn } from "@/lib/utils"
import MarkdownRenderer from "../MarkdownRenderer"
import MessageActions from "./MessageActions"
import InferenceTurnHeader from "./InferenceTurnHeader"
import MessagePartsRenderer from "./MessagePartsRenderer"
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
import TypingIndicator from "./TypingIndicator"

interface ChatMessageProps {
  content?: string
  timestamp: number | Date
  isUser: boolean
  isOptimistic?: boolean
  // Source identifies the origin (e.g. "realtime" for live mode summaries)
  source?: string
  // Action visibility control
  hideActions?: {
    delete?: boolean
  }
  /**
   * True only for the single latest user/assistant pair in the active thread
   * (and only relevant when isUser). Gates the Edit action — editing an
   * older pair would desync the conversation, so it's restricted to the
   * most recent turn. Callers should also exclude a pair that is currently
   * streaming its assistant response.
   */
  isLatestMessagePair?: boolean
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
  menuProps: {
    id: string
  }
  // Progressive image rendering (only for partial images during streaming)
  imagePartial?: string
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
  /** Explicit owner/admin capability for the graph's owning company. */
  canModerate?: boolean
}

export default function ChatMessage(rawProps: ChatMessageProps) {
  // SolidJS: Use mergeProps for defaults instead of destructuring
  const props = mergeProps(
    {
      isOptimistic: false,
      hideActions: {},
    },
    rawProps
  )

  // Memoize the user avatar so streamed assistant tokens do not force image work.
  const avatar = createMemo(() => props.userAvatarSrc ?? DEFAULT_USER_AVATAR)
  // Another member's user row in a shared-graph group chat (never self/Ditto —
  // the feed only sets senderTag for those rows, and we re-gate on isUser here).
  const senderIdentity = createMemo(() =>
    props.isUser ? (props.senderTag ?? null) : null
  )
  const t = useT()
  const { confirmMemoryDeletion } = createMemoryDeletion()
  const compose = useComposeContext()

  const onDelete = () => {
    triggerHaptic(HapticPattern.Light)
    if (props.isOptimistic) return
    confirmMemoryDeletion(props.menuProps.id, { kgID: props.kgID })
  }

  // Shared with the copy action below — collects the plain text for this
  // message from whichever representation is populated (v2 parts preferred,
  // legacy content as a fallback).
  const getMessageText = (): string => {
    if (props.inputParts) {
      return props.inputParts
        .filter((part) => part.type === "text")
        .map((part) => part.content)
        .join("")
    }
    if (props.outputParts) {
      return props.outputParts
        .filter((part) => part.type === "text")
        .map((part) => part.content)
        .join("")
    }
    return props.content ?? ""
  }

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
    const text = getMessageText()
    if (props.kgID !== undefined) {
      compose.beginMessageEdit(props.menuProps.id, text, props.kgID)
    } else {
      compose.beginMessageEdit(props.menuProps.id, text)
    }
    compose.focusMainInput()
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
  const isArtifactEdit = () => props.source === "artifact_edit"
  const isAgentMemory = () => props.isUser && !!props.isAgentSaved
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
  // "mcp" is the save_memory default when the client sent no name; anything
  // else is the saving client/agent (e.g. "claude-code", "cursor", "chatgpt").
  const agentMemorySourceLabel = () =>
    props.source && props.source !== "mcp" ? props.source : t(msg("an agent"))
  const isAndroidExplicitContentHidden = () =>
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    hasAndroidExplicitContentSafety(
      props.isUser ? props.inputParts : props.outputParts
    )
  const shouldShowPendingModerationSmoke = () =>
    !props.isUser &&
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    (props.pendingModerationText?.length ?? 0) > 0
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

  return (
    // Outer wrapper: stack messages vertically, align left/right
    <div
      class={cn(
        "flex flex-col w-full", // stack each message
        props.isUser ? "items-end" : "items-start" // shift row right/left via flex-col cross-axis
      )}
    >
      {/* Chat bubble - render for content OR optimistic messages without content */}
      <Show when={hasContent() || props.isOptimistic}>
        <div class="max-w-[95%] pt-2 overflow-visible relative">
          <Show
            when={isRealtimeSummary()}
            fallback={
              <Show
                when={isArtifactEdit()}
                fallback={
                  <Card
                    class={cn(
                      "py-0",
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
                          <T>
                            Saved to memory by{" "}
                            <Var>{agentMemorySourceLabel()}</Var>
                          </T>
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
                    <CardContent class="p-3 sm:p-4 relative">
                      {/* Message content with markdown rendering */}
                      <div
                        class={cn(
                          "prose dark:prose-invert max-w-none text-base",
                          props.isUser ? "chat-text-user" : "chat-text-agent"
                        )}
                      >
                        {/* Show skeleton placeholder for optimistic messages without content */}
                        <Show when={props.isOptimistic && !hasContent()}>
                          <div class="flex flex-col gap-2 animate-pulse min-w-[120px]">
                            <div class="h-3 bg-muted-foreground/20 rounded w-3/4"></div>
                            <div class="h-3 bg-muted-foreground/20 rounded w-1/2"></div>
                          </div>
                        </Show>

                        {/* Render v2 parts if provided (images/files already presigned) */}
                        <Show when={props.inputParts && props.isUser}>
                          <MessagePartsRenderer
                            parts={props.inputParts!}
                            keyPrefix="in"
                          />
                        </Show>
                        <Show when={props.outputParts && !props.isUser}>
                          <Show
                            when={structuredOutput()}
                            fallback={
                              <MessagePartsRenderer
                                parts={props.outputParts!}
                                keyPrefix="out"
                                streamingArgs={props.streamingArgs}
                                isMessageStreaming={props.isOptimistic}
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
                          <MarkdownRenderer>{props.content}</MarkdownRenderer>
                        </Show>
                      </div>
                    </CardContent>
                  </Card>
                }
              >
                {/* File edit bubble — violet card for both user and assistant */}
                <div class="bg-violet-50 dark:bg-violet-950/30 rounded-md border border-violet-200 dark:border-violet-800">
                  <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
                    <Pencil
                      size={14}
                      class="text-violet-600 dark:text-violet-400"
                    />
                    <span class="text-xs font-medium text-violet-600 dark:text-violet-400">
                      {props.isUser ? (
                        <T>File edit request</T>
                      ) : (
                        <T>File edit response</T>
                      )}
                    </span>
                  </div>
                  <div
                    class={cn(
                      "prose dark:prose-invert max-w-none px-3 pb-3 text-violet-900 dark:text-violet-100 text-base",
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
                        isMessageStreaming={props.isOptimistic}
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
                      <MarkdownRenderer>{props.content}</MarkdownRenderer>
                    </Show>
                  </div>
                </div>
              </Show>
            }
          >
            {/* Collapsible voice session summary */}
            <Collapsible open={summaryOpen()} onOpenChange={setSummaryOpen}>
              <div class="bg-orange-50 dark:bg-orange-950/30 rounded-md border border-orange-200 dark:border-orange-800">
                <CollapsibleTrigger asChild>
                  <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-orange-100 dark:hover:bg-orange-900/30 transition-colors rounded-md">
                    <Mic
                      size={16}
                      class="text-orange-600 dark:text-orange-400"
                    />
                    <span class="flex-1 text-sm font-medium text-orange-700 dark:text-orange-300">
                      <T>Voice session summary</T>
                    </span>
                    <Show
                      when={summaryOpen()}
                      fallback={
                        <ChevronRight
                          size={16}
                          class="text-orange-600 dark:text-orange-400"
                        />
                      }
                    >
                      <ChevronDown
                        size={16}
                        class="text-orange-600 dark:text-orange-400"
                      />
                    </Show>
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent class="px-3 pb-3">
                  <div
                    class={cn(
                      "prose dark:prose-invert max-w-none text-orange-900 dark:text-orange-100 text-base",
                      props.isUser ? "chat-text-user" : "chat-text-agent"
                    )}
                  >
                    <Show
                      when={props.outputParts && props.outputParts.length > 0}
                    >
                      <MessagePartsRenderer
                        parts={props.outputParts!}
                        keyPrefix="out"
                        isMessageStreaming={props.isOptimistic}
                      />
                    </Show>
                    <Show
                      when={
                        !(props.outputParts && props.outputParts.length > 0)
                      }
                    >
                      <MarkdownRenderer>{props.content}</MarkdownRenderer>
                    </Show>
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          </Show>
        </div>
      </Show>

      {/* Gutter area with Avatar, Action Buttons, and Timestamp */}
      <div
        class={cn(
          "mt-1.5 mb-1.5 flex items-center gap-2 w-full",
          props.isUser ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Avatar. Other-author rows (shared-graph group chat) get colored
            initials — we don't have the author's photo, and showing the
            VIEWER's avatar on someone else's message would be wrong. */}
        <div
          class="shrink-0"
          role="img"
          aria-label={
            !props.isUser
              ? t(msg("Ditto assistant message"))
              : senderIdentity()?.resolved
                ? t(msg("Message from {{name}}"), {
                    name: senderIdentity()!.label,
                  })
                : t(msg("User message"))
          }
        >
          <Avatar class="h-7 w-7 ring-1 ring-border shadow-sm shadow-paper">
            <Show when={!senderIdentity()}>
              <AvatarImage
                src={props.isUser ? avatar() : DITTO_AVATAR}
                alt={
                  props.isUser ? t(msg("User Avatar")) : t(msg("Ditto Avatar"))
                }
                class="object-cover"
                draggable={false}
              />
            </Show>
            <AvatarFallback
              aria-hidden="true"
              class={senderIdentity() ? "sender-avatar-fallback" : undefined}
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
        </div>

        {/* Unified flex container for both optimistic and non-optimistic states */}
        <div
          class={cn(
            "flex items-center gap-1.5 flex-1",
            props.isUser ? "flex-row-reverse" : "flex-row"
          )}
        >
          {/* Group-chat sender chip — shared-graph rows from OTHER members only */}
          <Show when={senderIdentity()}>
            {(identity) => <SenderTag identity={identity()} />}
          </Show>
          <div class="text-xs opacity-70 shrink-0">
            {formatChatTimestamp(props.timestamp)}
          </div>

          {/* Assistant optimistic: TypingIndicator, otherwise: MessageActions */}
          <Show
            when={props.isOptimistic && !props.isUser}
            fallback={
              <MessageActions
                isUser={props.isUser}
                pairID={props.menuProps.id}
                kgID={props.kgID}
                hideActions={props.hideActions}
                isOptimistic={props.isOptimistic}
                initialFeedbackType={props.feedbackType}
                initialFeedbackComment={props.feedbackComment}
                onCopy={async () => {
                  triggerHaptic(HapticPattern.Light)
                  if (isAndroidExplicitContentHidden()) return false

                  const textToCopy = getMessageText()

                  // Copy to clipboard - inline feedback handled by MessageActions.
                  // copyTextToClipboard falls back to execCommand on mobile
                  // WebViews where navigator.clipboard is unavailable (#1552).
                  if (textToCopy) {
                    const success = await copyTextToClipboard(textToCopy)
                    if (!success) {
                      toast.error(t(msg("Failed to copy to clipboard")))
                    }
                    return success
                  }
                  return false
                }}
                onDelete={onDelete}
                canDelete={canDelete()}
                canEdit={canEdit()}
                onEdit={onEdit}
              />
            }
          >
            <TypingIndicator />
          </Show>
        </div>
      </div>
    </div>
  )
}
