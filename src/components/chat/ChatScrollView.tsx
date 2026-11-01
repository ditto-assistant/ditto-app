import {
  type Component,
  createContext,
  createEffect,
  onCleanup,
  onSettled,
  useContext,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { msg, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import type { ChatScrollController } from "@/lib/chat/scrollController"
import type { VirtualRows } from "@/lib/chat/virtualRows"
import { A11Y_CONSTANTS } from "@/components/ChatFeed/constants"

/** What the Jump-to-latest overlay needs from whichever feed is on screen. */
export interface ScrollToBottomControl {
  visible: boolean
  isStreaming: boolean
  label: string
  description: string
  activate: () => void
}

/** Chrome floating over the feed (the time-position bar) moves it only
 * through the controller. */
export interface ScrollOverlayControls {
  container: () => HTMLElement | undefined
  /** Bring this scroll offset to the top of the feed, as the reader's choice. */
  scrollToOffset: (top: number) => void
  /** The same action as the "Jump to latest" control. */
  scrollToLatest: () => void
}

interface ChatScrollContextValue {
  controller: ChatScrollController
  virtual?: VirtualRows
}

const ChatScrollContext = createContext<ChatScrollContextValue | null>(null)

export const useChatScroll = (): ChatScrollContextValue | null =>
  useContext(ChatScrollContext)

interface ChatScrollViewProps {
  controller: ChatScrollController
  virtual?: VirtualRows
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** A non-null value that changes lands the feed: latest, or a resumed row. */
  landKey?: string | null
  isStreaming?: boolean
  onScrollControlChange?: (control: ScrollToBottomControl | null) => void
  onAtTopChange?: (atTop: boolean) => void
  overlay?: (controls: ScrollOverlayControls) => JSX.Element
}

/**
 * The chat feed's scroller. Layout only; the controller owns every write.
 *
 * `.messages-scroll-view` is a `container-type: size` box so the last row can
 * size itself with `cqh`, and two zero-height
 * sentinels bracket the content for the controller's IntersectionObservers.
 * Styles live in ChatFeed.css ("Scroll foundation").
 */
const ChatScrollView: Component<ChatScrollViewProps> = (props) => {
  const t = useT()
  let scroller: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  let topSentinel: HTMLDivElement | undefined
  let bottomSentinel: HTMLDivElement | undefined

  onSettled(() => {
    if (!scroller || !content || !topSentinel || !bottomSentinel) return
    const detach = props.controller.attach({
      scroller,
      content,
      topSentinel,
      bottomSentinel,
    })
    const detachVirtual = props.virtual?.attach(scroller)
    return () => {
      detachVirtual?.()
      detach()
    }
  })

  createEffect(
    () => props.landKey ?? null,
    (key, previous) => {
      if (key !== null && key !== previous) props.controller.land(key)
    }
  )

  const activate = () => {
    triggerHaptic(HapticPattern.Light)
    props.controller.scrollToLatest({ smooth: true })
  }

  const label = () =>
    props.isStreaming
      ? t(msg("Assistant is responding — jump to latest"))
      : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_LABEL
  const description = () =>
    props.isStreaming
      ? t(
          msg(
            "A response is still streaming below. Activates to jump to the latest message and resume following."
          )
        )
      : A11Y_CONSTANTS.SCROLL_TO_BOTTOM_DESCRIPTION

  createEffect(
    () => ({
      notify: props.onScrollControlChange,
      control: {
        visible: !props.controller.nearBottom(),
        isStreaming: !!props.isStreaming,
        label: label(),
        description: description(),
        activate,
      },
    }),
    ({ notify, control }) => {
      notify?.(control)
    }
  )
  createEffect(
    () => [props.onAtTopChange, props.controller.atTop()] as const,
    ([notify, atTop]) => {
      notify?.(atTop)
    }
  )
  onCleanup(() => {
    props.onScrollControlChange?.(null)
    props.onAtTopChange?.(false)
  })

  // Clear a text selection once a touch turns into a vertical scroll, so a
  // long-press selection does not extend as the feed moves (#549). Not a
  // scroll writer.
  onSettled(() => {
    const el = scroller
    if (!el) return
    let startX = 0
    let startY = 0
    let cleared = false
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
      cleared = false
    }
    const onMove = (event: TouchEvent) => {
      if (event.touches.length !== 1 || cleared) return
      const dy = Math.abs(event.touches[0].clientY - startY)
      const dx = Math.abs(event.touches[0].clientX - startX)
      if (dy > 8 && dy > dx) {
        const selection = window.getSelection()
        if (selection && selection.toString().length > 0) {
          selection.removeAllRanges()
        }
        cleared = true
      }
    }
    el.addEventListener("touchstart", onStart, { passive: true })
    el.addEventListener("touchmove", onMove, { passive: true })
    return () => {
      el.removeEventListener("touchstart", onStart)
      el.removeEventListener("touchmove", onMove)
    }
  })

  return (
    <ChatScrollContext
      value={{ controller: props.controller, virtual: props.virtual }}
    >
      <div
        class={props.class}
        style={props.style}
        role={props.role}
        aria-label={props["aria-label"]}
        // role="log" is implicitly aria-live="polite"; marking it busy while
        // streaming makes assistive tech present the finished reply once
        // instead of token by token.
        aria-busy={props.isStreaming ? "true" : undefined}
      >
        <div
          ref={(element) => {
            scroller = element
          }}
          class={props.scrollViewClassName || "messages-scroll-view"}
          data-chat-scroll-owner="controller"
        >
          <div
            ref={(element) => {
              topSentinel = element
            }}
            class="chat-scroll-sentinel"
            data-chat-scroll-sentinel="top"
            aria-hidden="true"
          />
          <div
            ref={(element) => {
              content = element
            }}
            class="chat-scroll-content"
          >
            {props.children}
          </div>
          <div
            ref={(element) => {
              bottomSentinel = element
            }}
            class="chat-scroll-sentinel"
            data-chat-scroll-sentinel="bottom"
            aria-hidden="true"
          />
        </div>
        {props.overlay?.({
          container: () => scroller,
          scrollToOffset: (top) => props.controller.scrollToOffset(top),
          scrollToLatest: activate,
        })}
      </div>
    </ChatScrollContext>
  )
}

export default ChatScrollView
