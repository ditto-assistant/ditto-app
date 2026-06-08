import { ChevronDown, ChevronRight, Mic, Pencil } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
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

import { useFontSize } from "@/hooks/useFontSize"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { hasAndroidExplicitContentSafety } from "@/lib/androidModeration"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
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
  // Source identifies the origin (e.g. "realtime" for live mode summaries)
  source?: string
  // Action visibility control
  hideActions?: {
    delete?: boolean
  }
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
  /** Feedback data from conversations endpoint */
  feedbackType?: "like" | "dislike"
  feedbackComment?: string
  /** Profile avatar URL resolved once by the chat feed for user messages. */
  userAvatarSrc?: string | null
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
  const { fontSize } = useFontSize()
  const { confirmMemoryDeletion } = createMemoryDeletion()

  const onDelete = () => {
    triggerHaptic(HapticPattern.Light)
    if (props.isOptimistic) return
    confirmMemoryDeletion(props.menuProps.id)
  }

  // Memoize hasContent: avoids re-evaluating array length checks on every
  // reactive read. For finalized messages this never changes; for the streaming
  // message it only flips from false→true once (when the first chunk arrives).
  const hasContent = createMemo(
    () =>
      props.content ||
      (props.outputParts && props.outputParts.length > 0) ||
      (props.inputParts && props.inputParts.length > 0)
  )

  const isRealtimeSummary = () => props.source === "realtime" && !props.isUser
  const isArtifactEdit = () => props.source === "artifact_edit"
  const isAndroidExplicitContentHidden = () =>
    isNativePlatform() &&
    getPlatformInfo().isAndroid &&
    hasAndroidExplicitContentSafety(
      props.isUser ? props.inputParts : props.outputParts
    )
  const [summaryOpen, setSummaryOpen] = createSignal(false)

  let contentRef: HTMLDivElement | undefined
  let fileEditRef: HTMLDivElement | undefined

  const [isTooTall, setIsTooTall] = createSignal(false)
  const [isExpanded, setIsExpanded] = createSignal(false)

  const [isFileEditTooTall, setIsFileEditTooTall] = createSignal(false)
  const [isFileEditExpanded, setIsFileEditExpanded] = createSignal(false)

  createEffect(() => {
    const el = contentRef
    if (el) {
      requestAnimationFrame(() => {
        if (el.scrollHeight > 360) {
          setIsTooTall(true)
        }
      })
    }
  })

  createEffect(() => {
    const el = fileEditRef
    if (el) {
      requestAnimationFrame(() => {
        if (el.scrollHeight > 360) {
          setIsFileEditTooTall(true)
        }
      })
    }
  })

  const toggleExpanded = () => {
    const el = contentRef
    if (!el) {
      setIsExpanded(!isExpanded())
      return
    }

    const scrollContainer = el.closest(
      ".messages-scroll-view"
    ) as HTMLElement | null
    if (!scrollContainer) {
      setIsExpanded(!isExpanded())
      return
    }

    const wasExpanded = isExpanded()
    const containerRect = scrollContainer.getBoundingClientRect()
    const rectBefore = el.getBoundingClientRect()
    const relativeTopBefore = rectBefore.top - containerRect.top
    const relativeBottomBefore = rectBefore.bottom - containerRect.top

    setIsExpanded(!wasExpanded)

    // Wait for the DOM update and layout to recalculate
    requestAnimationFrame(() => {
      const rectAfter = el.getBoundingClientRect()
      const relativeTopAfter = rectAfter.top - containerRect.top
      const relativeBottomAfter = rectAfter.bottom - containerRect.top

      const originalScrollBehavior = scrollContainer.style.scrollBehavior
      scrollContainer.style.scrollBehavior = "auto"

      if (wasExpanded) {
        // Collapsing (Show Less)
        if (relativeTopBefore < 0) {
          // If the top was scrolled off the top of the viewport, keep the bottom/button at the same viewport position
          const deltaBottom = relativeBottomAfter - relativeBottomBefore
          scrollContainer.scrollTop = Math.max(
            0,
            scrollContainer.scrollTop + deltaBottom
          )
        } else {
          // Keep the top of the bubble at the same viewport position
          const deltaTop = relativeTopAfter - relativeTopBefore
          if (Math.abs(deltaTop) > 0.5) {
            scrollContainer.scrollTop = Math.max(
              0,
              scrollContainer.scrollTop + deltaTop
            )
          }
        }
      } else {
        // Expanding (Show More)
        // Keep the top of the bubble at the same viewport position
        const deltaTop = relativeTopAfter - relativeTopBefore
        if (Math.abs(deltaTop) > 0.5) {
          scrollContainer.scrollTop = Math.max(
            0,
            scrollContainer.scrollTop + deltaTop
          )
        }
      }

      scrollContainer.style.scrollBehavior = originalScrollBehavior
    })
  }

  const toggleFileEditExpanded = () => {
    const el = fileEditRef
    if (!el) {
      setIsFileEditExpanded(!isFileEditExpanded())
      return
    }

    const scrollContainer = el.closest(
      ".messages-scroll-view"
    ) as HTMLElement | null
    if (!scrollContainer) {
      setIsFileEditExpanded(!isFileEditExpanded())
      return
    }

    const wasExpanded = isFileEditExpanded()
    const containerRect = scrollContainer.getBoundingClientRect()
    const rectBefore = el.getBoundingClientRect()
    const relativeTopBefore = rectBefore.top - containerRect.top
    const relativeBottomBefore = rectBefore.bottom - containerRect.top

    setIsFileEditExpanded(!wasExpanded)

    requestAnimationFrame(() => {
      const rectAfter = el.getBoundingClientRect()
      const relativeTopAfter = rectAfter.top - containerRect.top
      const relativeBottomAfter = rectAfter.bottom - containerRect.top

      const originalScrollBehavior = scrollContainer.style.scrollBehavior
      scrollContainer.style.scrollBehavior = "auto"

      if (wasExpanded) {
        // Collapsing (Show Less)
        if (relativeTopBefore < 0) {
          const deltaBottom = relativeBottomAfter - relativeBottomBefore
          scrollContainer.scrollTop = Math.max(
            0,
            scrollContainer.scrollTop + deltaBottom
          )
        } else {
          const deltaTop = relativeTopAfter - relativeTopBefore
          if (Math.abs(deltaTop) > 0.5) {
            scrollContainer.scrollTop = Math.max(
              0,
              scrollContainer.scrollTop + deltaTop
            )
          }
        }
      } else {
        // Expanding (Show More)
        const deltaTop = relativeTopAfter - relativeTopBefore
        if (Math.abs(deltaTop) > 0.5) {
          scrollContainer.scrollTop = Math.max(
            0,
            scrollContainer.scrollTop + deltaTop
          )
        }
      }

      scrollContainer.style.scrollBehavior = originalScrollBehavior
    })
  }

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
                        ? "bg-card text-card-foreground dark:bg-zinc-800 dark:text-zinc-50 border border-border dark:border-zinc-700 rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm paper-2"
                        : "bg-card text-card-foreground border border-border rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm paper-2",
                      props.isOptimistic &&
                        "border border-dashed border-opacity-20"
                    )}
                  >
                    <CardContent class="p-3 sm:p-4 relative flex flex-col min-w-0">
                      {/* Message content with markdown rendering */}
                      <div
                        ref={contentRef}
                        class={cn(
                          "relative overflow-hidden w-full",
                          isTooTall() && !isExpanded()
                            ? "max-h-[320px]"
                            : "max-h-none"
                        )}
                      >
                        <div
                          class={cn(
                            "prose dark:prose-invert max-w-none w-full break-words",
                            props.isUser && "user-chat-bubble-content",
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

                        {/* Fade overlay */}
                        <Show when={isTooTall() && !isExpanded()}>
                          <div
                            class={cn(
                              "absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t pointer-events-none",
                              props.isUser
                                ? "from-card dark:from-zinc-800 to-transparent"
                                : "from-card to-transparent"
                            )}
                          />
                        </Show>
                      </div>

                      {/* Expand / Collapse Button */}
                      <Show when={isTooTall()}>
                        <div class="mt-2 flex justify-center border-t border-border/40 pt-2 shrink-0">
                          <button
                            type="button"
                            onClick={toggleExpanded}
                            class={cn(
                              "inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded hover:bg-muted/50 transition-colors",
                              props.isUser
                                ? "text-muted-foreground hover:text-foreground dark:text-zinc-300 dark:hover:text-zinc-50 dark:hover:bg-white/10"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <Show
                              when={isExpanded()}
                              fallback={
                                <>
                                  <span>Show more</span>
                                  <ChevronDown class="h-3.5 w-3.5" />
                                </>
                              }
                            >
                              <>
                                <span>Show less</span>
                                <ChevronDown class="h-3.5 w-3.5 rotate-180" />
                              </>
                            </Show>
                          </button>
                        </div>
                      </Show>
                    </CardContent>
                  </Card>
                }
              >
                {/* File edit bubble — violet card for both user and assistant */}
                <div class="bg-violet-50 dark:bg-violet-950/30 rounded-md border border-violet-200 dark:border-violet-800 flex flex-col">
                  <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
                    <Pencil
                      size={14}
                      class="text-violet-600 dark:text-violet-400"
                    />
                    <span class="text-xs font-medium text-violet-600 dark:text-violet-400">
                      {props.isUser
                        ? "File edit request"
                        : "File edit response"}
                    </span>
                  </div>
                  <div
                    ref={fileEditRef}
                    class={cn(
                      "relative overflow-hidden w-full px-3",
                      isFileEditTooTall() && !isFileEditExpanded()
                        ? "max-h-[320px]"
                        : "max-h-none"
                    )}
                  >
                    <div
                      class={cn(
                        "prose dark:prose-invert max-w-none pb-3 text-violet-900 dark:text-violet-100 w-full break-words",
                        props.isUser && "user-chat-bubble-content",
                        fontSize() === "small" && "text-sm",
                        fontSize() === "medium" && "text-base",
                        fontSize() === "large" && "text-lg"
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

                    {/* Fade overlay */}
                    <Show when={isFileEditTooTall() && !isFileEditExpanded()}>
                      <div class="absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t from-violet-50 dark:from-violet-950/30 to-transparent pointer-events-none" />
                    </Show>
                  </div>

                  {/* Expand / Collapse Button */}
                  <Show when={isFileEditTooTall()}>
                    <div class="flex justify-center border-t border-violet-200 dark:border-violet-800/40 py-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={toggleFileEditExpanded}
                        class="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/35 transition-colors"
                      >
                        <Show
                          when={isFileEditExpanded()}
                          fallback={
                            <>
                              <span>Show more</span>
                              <ChevronDown class="h-3.5 w-3.5" />
                            </>
                          }
                        >
                          <>
                            <span>Show less</span>
                            <ChevronDown class="h-3.5 w-3.5 rotate-180" />
                          </>
                        </Show>
                      </button>
                    </div>
                  </Show>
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
                      Voice session summary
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
                      "prose dark:prose-invert max-w-none text-orange-900 dark:text-orange-100",
                      fontSize() === "small" && "text-sm",
                      fontSize() === "medium" && "text-base",
                      fontSize() === "large" && "text-lg"
                    )}
                  >
                    <Show
                      when={props.outputParts && props.outputParts.length > 0}
                    >
                      <MessagePartsRenderer
                        parts={props.outputParts!}
                        keyPrefix="out"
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
        {/* Avatar */}
        <div
          class="shrink-0"
          role="img"
          aria-label={props.isUser ? "User message" : "Ditto assistant message"}
        >
          <Show
            when={props.isUser}
            fallback={
              <div class="flex items-center justify-center h-7 w-7 rounded-full bg-card shadow-paper ring-1 ring-border/70">
                <div
                  class="h-[12px] w-[14px] bg-foreground transition-colors"
                  style={{
                    "mask-image": "url(/assets/ditto-smile.svg)",
                    "-webkit-mask-image": "url(/assets/ditto-smile.svg)",
                    "mask-size": "contain",
                    "-webkit-mask-size": "contain",
                    "mask-repeat": "no-repeat",
                    "-webkit-mask-repeat": "no-repeat",
                    "mask-position": "center",
                    "-webkit-mask-position": "center",
                  }}
                />
              </div>
            }
          >
            <Avatar class="h-7 w-7 ring-1 ring-border shadow-sm shadow-paper">
              <AvatarImage
                src={avatar()}
                alt="User Avatar"
                class="object-cover"
                draggable={false}
              />
              <AvatarFallback aria-hidden="true">U</AvatarFallback>
            </Avatar>
          </Show>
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
                initialFeedbackType={props.feedbackType}
                initialFeedbackComment={props.feedbackComment}
                onCopy={async () => {
                  triggerHaptic(HapticPattern.Light)
                  if (isAndroidExplicitContentHidden()) return false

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
