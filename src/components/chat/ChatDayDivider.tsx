import { type Component, createSignal } from "solid-js"
import { useAppLocale, useT } from "@/i18n"
import { formatChatDayLabel, localDayKey } from "@/lib/chatTimeDistance"

const [chatClock, setChatClock] = createSignal(Date.now())
let chatClockTimer: ReturnType<typeof setInterval> | undefined

/**
 * The current time, refreshed once a minute: enough for labels counted in
 * hours and days, and one timer for every label on the page.
 */
export const useChatClock = (): (() => number) => {
  if (chatClockTimer === undefined && typeof window !== "undefined") {
    chatClockTimer = setInterval(() => setChatClock(Date.now()), 60_000)
  }
  return chatClock
}

/**
 * Timeline row marking where a calendar day begins in a chat that spans
 * several: "Today", "Yesterday", "Tuesday", then the date.
 *
 * Like the conversation-start marker it does not carry the `message-pair`
 * class: the scroll machinery and the simulator probe treat that class as an
 * anchor row.
 */
export const ChatDayDivider: Component<{ at: Date }> = (props) => {
  const t = useT()
  const { locale } = useAppLocale()
  const now = useChatClock()
  const label = () => formatChatDayLabel(props.at.getTime(), now(), t, locale())
  return (
    <div
      role="separator"
      aria-label={label()}
      data-testid="chat-day-divider"
      data-chat-day={localDayKey(props.at.getTime())}
      class="flex w-full items-center justify-center gap-3 pt-5 pb-2 text-xs font-medium text-muted-foreground"
    >
      <span aria-hidden="true" class="h-px min-w-4 flex-1 bg-border/60" />
      <time class="shrink-0" dateTime={localDayKey(props.at.getTime())}>
        {label()}
      </time>
      <span aria-hidden="true" class="h-px min-w-4 flex-1 bg-border/60" />
    </div>
  )
}
