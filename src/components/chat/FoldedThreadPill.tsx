import { CornerUpLeft, MessagesSquare } from "lucide-solid"
import { type Component } from "solid-js"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { formatChatDayLabel } from "@/lib/chatTimeDistance"
import type { FoldedThreadMarker } from "@/lib/foldedThreads"

interface FoldedThreadPillProps {
  thread: FoldedThreadMarker
  onOpen: (threadId: string) => void
}

/**
 * One of the agent's other chats, at the point in its main chat where that
 * chat began (DITTO-2110). Tapping it opens the chat. Like the conversation
 * divider it does not carry the `message-pair` class, which the scroll
 * machinery and the simulator probe treat as an anchor row.
 */
export const FoldedThreadPill: Component<FoldedThreadPillProps> = (props) => {
  const t = useT()
  const { locale } = useAppLocale()
  // A chat day label for a past day does not change while the pill is shown,
  // so the time it was drawn at is enough of a clock.
  const day = () =>
    formatChatDayLabel(props.thread.at.getTime(), Date.now(), t, locale())
  const label = () =>
    t(msg("Open the chat “{{title}}” from {{day}}"), {
      title: props.thread.title || t(msg("Untitled chat")),
      day: day(),
    })
  return (
    <div
      data-testid="folded-thread-pill"
      data-thread-id={props.thread.threadId}
      class="flex w-full justify-center py-2"
    >
      <button
        type="button"
        onClick={() => props.onOpen(props.thread.threadId)}
        aria-label={label()}
        title={label()}
        class="inline-flex min-h-11 max-w-[85%] items-center gap-2 rounded-full bg-primary/15 px-4 text-sm font-medium text-foreground transition-colors hover:bg-primary/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <MessagesSquare class="h-4 w-4 shrink-0" aria-hidden="true" />
        <span class="truncate">
          {props.thread.title || t(msg("Untitled chat"))}
        </span>
        <span class="shrink-0 text-xs text-muted-foreground">
          {day()}
        </span>
      </button>
    </div>
  )
}

/**
 * Above a chat opened from its pill: it is one of the agent's older chats,
 * and the way back is to the main chat where everything continues.
 */
export const FoldedThreadBackBar: Component<{ onBack: () => void }> = (
  props
) => (
  <div
    data-testid="folded-thread-back-bar"
    class="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-2 pb-3 text-xs text-muted-foreground"
  >
    <span>
      <T>An earlier chat, now part of the main chat.</T>
    </span>
    <button
      type="button"
      onClick={() => props.onBack()}
      data-testid="folded-thread-back"
      class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <CornerUpLeft class="h-3.5 w-3.5" aria-hidden="true" />
      <T>Back to main chat</T>
    </button>
  </div>
)
