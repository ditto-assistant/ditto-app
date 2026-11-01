import {
  type Component,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { ArrowDown, ArrowUp, ChevronDown } from "@/components/shell/AppIcons"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { ScrollOverlayControls } from "@/components/chat/ChatScrollView"
import { msg, T, useAppLocale, useT } from "@/i18n"
import {
  formatChatDayDetail,
  formatChatDayLabel,
  formatChatTimeDistance,
  localDayKey,
} from "@/lib/chatTimeDistance"
import { useChatClock } from "./ChatDayDivider"

/**
 * Rows that say when they were sent. These are the feed's row frames
 * (FeedRowFrame in ChatFeed), which stay in the DOM while a virtualized row is
 * unmounted, so the days menu and the reading position cover every loaded row.
 */
const TIMED_ROW_SELECTOR = "[data-feed-row][data-row-time]"
/** Nearer the latest message than this, the reader is not "back in time". */
const AWAY_FROM_LATEST_PX = 120
/** The bar's own height plus its offset: a row under it is not yet "in view". */
const BAR_CLEARANCE_PX = 48

interface ChatDay {
  key: string
  /** When the day's first loaded message was sent. */
  at: number
  messageId: string
}

export interface OlderMessagesAction {
  available: boolean
  activate: () => void
}

interface ChatTimePositionBarProps extends ScrollOverlayControls {
  /** Read when the menu opens, never while rendering. */
  olderMessages: () => OlderMessagesAction
}

const timeOf = (row: HTMLElement) => Number(row.dataset.rowTime)

/** The first timed row that reaches below the bar, by binary search. */
const topVisibleRow = (container: HTMLElement): HTMLElement | undefined => {
  const rows = container.querySelectorAll<HTMLElement>(TIMED_ROW_SELECTOR)
  const boundary = container.getBoundingClientRect().top + BAR_CLEARANCE_PX
  let low = 0
  let high = rows.length - 1
  let found: HTMLElement | undefined
  while (low <= high) {
    const middle = (low + high) >> 1
    if (rows[middle].getBoundingClientRect().bottom > boundary) {
      found = rows[middle]
      high = middle - 1
    } else {
      low = middle + 1
    }
  }
  return found
}

/** The days in the loaded window, oldest first, each with its first row. */
const loadedDays = (container: HTMLElement): ChatDay[] => {
  const days: ChatDay[] = []
  let currentKey = ""
  for (const row of container.querySelectorAll<HTMLElement>(
    TIMED_ROW_SELECTOR
  )) {
    const at = timeOf(row)
    const key = localDayKey(at)
    const messageId = row.dataset.rowMessageId
    if (!key || !messageId || key === currentKey) continue
    currentKey = key
    days.push({ key, at, messageId })
  }
  return days
}

/**
 * Floating label at the top of the chat feed that says how far back the
 * reader has scrolled ("2 hours ago", "Yesterday", "Tuesday", "A week ago",
 * then the date), and opens a menu to jump between the days of the chat.
 *
 * It reads the rendered rows, not the conversation queries: it sits outside
 * the message list's Suspense boundary and must never be a reason for the
 * feed to re-suspend. It is shown only once the reader is away from the
 * latest message and what they are reading is at least an hour old.
 */
export const ChatTimePositionBar: Component<ChatTimePositionBarProps> = (
  props
) => {
  const t = useT()
  const { locale } = useAppLocale()
  const now = useChatClock()
  const [readingAt, setReadingAt] = createSignal<number | null>(null)
  const [open, setOpen] = createSignal(false)
  const [days, setDays] = createSignal<ChatDay[]>([])
  const [older, setOlder] = createSignal<OlderMessagesAction | null>(null)

  let frame: number | undefined
  const measure = () => {
    frame = undefined
    const container = props.container()
    if (!container) return
    const fromLatest =
      container.scrollHeight - container.scrollTop - container.clientHeight
    if (fromLatest < AWAY_FROM_LATEST_PX) {
      setReadingAt(null)
      return
    }
    const row = topVisibleRow(container)
    const at = row ? timeOf(row) : Number.NaN
    setReadingAt(Number.isFinite(at) ? at : null)
  }
  const scheduleMeasure = () => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(measure)
  }

  onSettled(() => {
    const container = props.container()
    if (!container) return
    container.addEventListener("scroll", scheduleMeasure, { passive: true })
    // Rows arriving or resizing move the reading position without a scroll.
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(container)
    const content =
      container.querySelector(".chat-scroll-content") ??
      container.firstElementChild
    if (content) observer.observe(content)
    scheduleMeasure()
    return () => {
      container.removeEventListener("scroll", scheduleMeasure)
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  })

  const position = createMemo(() => {
    const at = readingAt()
    return at === null ? null : formatChatTimeDistance(at, now(), t, locale())
  })

  const onOpenChange = (next: boolean) => {
    if (next) {
      const container = props.container()
      setDays(container ? loadedDays(container) : [])
      setOlder(props.olderMessages())
    }
    setOpen(next)
  }

  const jumpToDay = (day: ChatDay) => {
    const container = props.container()
    const row = container?.querySelector<HTMLElement>(
      `${TIMED_ROW_SELECTOR}[data-row-message-id="${CSS.escape(day.messageId)}"]`
    )
    if (!container || !row) return
    // Land on the marker that introduces the day, when one sits above its
    // first message, so the reader arrives at the heading and not under it.
    let target: HTMLElement = row
    const marker = row.previousElementSibling
    if (
      marker instanceof HTMLElement &&
      (marker.dataset.feedRowKind === "day" ||
        marker.dataset.feedRowKind === "conversation-start")
    ) {
      target = marker
    }
    props.scrollToOffset(
      container.scrollTop +
        target.getBoundingClientRect().top -
        container.getBoundingClientRect().top -
        BAR_CLEARANCE_PX
    )
  }

  return (
    <Show when={position() || open()}>
      <div
        class="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3 animate-in fade-in-0 slide-in-from-top-1 duration-150"
        data-testid="chat-time-position"
      >
        <DropdownMenu
          open={open()}
          onOpenChange={onOpenChange}
          placement="bottom"
        >
          <DropdownMenuTrigger
            type="button"
            data-testid="chat-time-position-trigger"
            aria-label={
              position()
                ? t(
                    msg("Reading messages from {{when}}. Jump to another day"),
                    {
                      when: [position()?.label, position()?.detail]
                        .filter(Boolean)
                        .join(", "),
                    }
                  )
                : t(msg("Jump to another day"))
            }
            // The pill is 32px tall; the pseudo-element extends its hit area
            // to a full 44px touch target without thickening the bar.
            class="pointer-events-auto relative flex h-8 max-w-full items-center gap-1.5 rounded-full bg-popover px-3 text-xs font-medium text-foreground shadow-lg ring-1 ring-border transition-colors before:absolute before:-inset-y-1.5 before:inset-x-0 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span class="truncate" data-testid="chat-time-position-label">
              {position()?.label ?? t(msg("Jump to another day"))}
            </span>
            <Show when={position()?.detail}>
              {(detail) => (
                <span class="shrink-0 font-normal text-muted-foreground">
                  {detail()}
                </span>
              )}
            </Show>
            <ChevronDown
              class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            class="max-h-80 min-w-[13rem]"
            data-testid="chat-time-position-menu"
          >
            <Show when={older()?.available}>
              <DropdownMenuItem onSelect={() => older()?.activate()}>
                <ArrowUp aria-hidden="true" />
                <T>Load older messages</T>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </Show>
            <For each={days()}>
              {(day) => (
                <DropdownMenuItem
                  class="justify-between gap-6"
                  data-chat-day={day.key}
                  onSelect={() => jumpToDay(day)}
                >
                  <span>{formatChatDayLabel(day.at, now(), t, locale())}</span>
                  <span class="text-xs font-normal text-muted-foreground">
                    {formatChatDayDetail(day.at, now(), locale())}
                  </span>
                </DropdownMenuItem>
              )}
            </For>
            <Show when={days().length > 0}>
              <DropdownMenuSeparator />
            </Show>
            <DropdownMenuItem onSelect={() => props.scrollToLatest()}>
              <ArrowDown aria-hidden="true" />
              <T>Latest</T>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Show>
  )
}
