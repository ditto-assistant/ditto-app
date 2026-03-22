import {
  Accessor,
  createMemo,
  createSignal,
  mergeProps,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import { ContentV2 } from "@/api/getMemories"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent } from "@/components/ui/card"
import { DEFAULT_USER_AVATAR, DITTO_AVATAR } from "@/constants"

import { useFontSize } from "@/hooks/useFontSize"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { formatChatTimestamp } from "@/lib/time"
import { cn } from "@/lib/utils"
import MarkdownRenderer from "../MarkdownRenderer"
import MessageActions from "./MessageActions"
import MessagePartsRenderer from "./MessagePartsRenderer"
import TypingIndicator from "./TypingIndicator"

interface ChatMessageProps {
  content?: string
  timestamp: number | Date
  isUser: boolean
  isOptimistic?: boolean
  // Action visibility control
  hideActions?: {
    delete?: boolean
    memories?: boolean
  }
  menuProps: {
    id: string
    onShowMemories: () => void
  }
  // Progressive image rendering (only for partial images during streaming)
  imagePartial?: string
  // v2 content arrays (already presigned by backend)
  inputParts?: ContentV2[]
  outputParts?: ContentV2[]
  /** Live streaming tool call args signal (only present during streaming) */
  streamingArgs?: Accessor<Map<string, string>>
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

  const userAvatar = useUserAvatar()
  // Memoize avatar: only recomputes when isUser or userAvatar change, not on
  // every streamed token that triggers parent re-evaluation.
  const avatar = createMemo(() =>
    props.isUser ? (userAvatar ?? DEFAULT_USER_AVATAR) : DITTO_AVATAR
  )
  const { fontSize } = useFontSize()
  const { confirmMemoryDeletion } = createMemoryDeletion()

  const onDelete = () => {
    triggerHaptic(HapticPattern.Light)
    if (props.isOptimistic) return
    confirmMemoryDeletion(props.menuProps.id)
  }

  // IntersectionObserver: track when assistant messages scroll into view
  // so we can lazy-load existing feedback from the server
  const [isVisible, setIsVisible] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let messageRef: HTMLDivElement | undefined

  onMount(() => {
    if (props.isUser || props.isOptimistic || !messageRef) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true)
          observer.disconnect()
        }
      },
      { threshold: 0.1 }
    )
    observer.observe(messageRef)
    onCleanup(() => observer.disconnect())
  })

  // Memoize hasContent: avoids re-evaluating array length checks on every
  // reactive read. For finalized messages this never changes; for the streaming
  // message it only flips from false→true once (when the first chunk arrives).
  const hasContent = createMemo(
    () =>
      props.content ||
      (props.outputParts && props.outputParts.length > 0) ||
      (props.inputParts && props.inputParts.length > 0)
  )

  return (
    // Outer wrapper: stack messages vertically, align left/right
    <div
      ref={messageRef}
      class={cn(
        "flex flex-col w-full", // stack each message
        props.isUser ? "items-end" : "items-start" // shift row right/left via flex-col cross-axis
      )}
    >
      {/* Chat bubble - render for content OR optimistic messages without content */}
      <Show when={hasContent() || props.isOptimistic}>
        <div class="max-w-[95%] pt-2 overflow-visible relative">
          <Card
            class={cn(
              "py-0",
              props.isUser
                ? "bg-secondary text-secondary-foreground rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm"
                : "bg-card text-card-foreground rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm",
              props.isOptimistic && "border border-dashed border-opacity-20"
            )}
          >
            <CardContent class="p-3 sm:p-4 relative">
              {/* Message content with markdown rendering */}
              <div
                class={cn(
                  "prose dark:prose-invert max-w-none",
                  fontSize() === "small" && "text-sm",
                  fontSize() === "medium" && "text-base",
                  fontSize() === "large" && "text-lg"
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
                  <MessagePartsRenderer
                    parts={props.outputParts!}
                    keyPrefix="out"
                    streamingArgs={props.streamingArgs}
                  />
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
        </div>
      </Show>

      {/* Gutter area with Avatar, Action Buttons, and Timestamp */}
      <div
        class={cn(
          "mt-1.5 mb-1.5 flex items-center gap-2 w-full",
          props.isUser ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Avatar */}
        <div
          class="shrink-0"
          role="img"
          aria-label={props.isUser ? "User message" : "Ditto assistant message"}
        >
          <Avatar class="h-7 w-7 ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50">
            <AvatarImage
              src={avatar()}
              alt={props.isUser ? "User Avatar" : "Ditto Avatar"}
              class="object-cover"
              draggable={false}
            />
            <AvatarFallback aria-hidden="true">
              {props.isUser ? "U" : "D"}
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
                hideActions={props.hideActions}
                isOptimistic={props.isOptimistic}
                isVisible={isVisible}
                onCopy={async () => {
                  triggerHaptic(HapticPattern.Light)

                  // Collect all text content first
                  let textToCopy = ""

                  if (props.inputParts) {
                    for (let i = 0; i < props.inputParts.length; i++) {
                      if (props.inputParts[i].type === "text") {
                        textToCopy += props.inputParts[i].content
                      }
                    }
                  } else if (props.outputParts) {
                    for (let i = 0; i < props.outputParts.length; i++) {
                      if (props.outputParts[i].type === "text") {
                        textToCopy += props.outputParts[i].content
                      }
                    }
                  } else if (props.content) {
                    // legacy support, todo remove this once we've migrated all messages
                    textToCopy = props.content
                  }

                  // Copy to clipboard - inline feedback handled by MessageActions
                  if (textToCopy) {
                    try {
                      await navigator.clipboard.writeText(textToCopy)
                      return true
                    } catch (e) {
                      console.error("Failed to copy to clipboard", e)
                      toast.error("Failed to copy to clipboard")
                      return false
                    }
                  }
                  return false
                }}
                onDelete={onDelete}
                onShowMemories={props.menuProps.onShowMemories}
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
