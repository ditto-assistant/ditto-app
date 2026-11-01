import {
  type Component,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import "../ChatFeed.css"
import { ChevronDown } from "@/components/shell/AppIcons"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, useT } from "@/i18n"
import {
  type ChatScrollSnapshot,
  createScrollController,
  type ScrollController,
} from "@/lib/chat/scrollController"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export interface ScrollOverlayControls {
  container: () => HTMLElement | undefined
  /** Bring this scroll offset to the top of the feed, as the reader's choice. */
  scrollToOffset: (top: number) => void
  /** The same action as the "Jump to latest" control. */
  scrollToLatest: () => void
}

interface ChatScrollerProps {
  children: JSX.Element
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  role?: JSX.AriaAttributes["role"]
  "aria-label"?: JSX.AriaAttributes["aria-label"]
  /** Identity of the transcript shown. A change lands at its latest message. */
  scopeKey: string
  /** The scope's rows are rendered (default true). Resume waits for this. */
  ready?: boolean
  isStreaming?: boolean
  /** Hide Jump to latest (for example while a non-transcript surface shows). */
  jumpHidden?: boolean
  /**
   * Consulted once per scope when it becomes ready. A snapshot resumes that
   * reading position instead of landing at the latest message.
   */
  resumeReadingPosition?: () => ChatScrollSnapshot | null
  onController?: (controller: ScrollController | null) => void
  onAtTopChange?: (atTop: boolean) => void
  /** Chrome that floats over the feed without scrolling with it. */
  overlay?: (controls: ScrollOverlayControls) => JSX.Element
}

/**
 * The chat feed's scroller. Owns no scroll policy itself: it mounts the
 * sentinels the ScrollController observes, hands the controller to its owner,
 * and renders Jump to latest as an overlay over the bottom of the scroller —
 * never inside the composer, so the composer's height never depends on where
 * the reader is.
 */
const ChatScroller: Component<ChatScrollerProps> = (props) => {
  const t = useT()
  const prefersReducedMotion = useReducedMotion()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let scrollerRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let topSentinelRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let bottomSentinelRef!: HTMLDivElement
  const [controller, setController] = createSignal<ScrollController | null>(
    null
  )

  onSettled(() => {
    const created = createScrollController({
      scroller: scrollerRef,
      topSentinel: topSentinelRef,
      bottomSentinel: bottomSentinelRef,
      prefersReducedMotion: () => prefersReducedMotion() === true,
    })
    setController(created)
    return () => {
      created.dispose()
    }
  })

  // Once per scope: land at the latest message right away (so rows arriving
  // under a skeleton are followed), then, when the scope is ready, either
  // resume a remembered reading position or stay at the latest message.
  let resolvedScope: string | undefined
  let landedScope: string | undefined
  createEffect(
    () => [controller(), props.scopeKey, props.ready ?? true] as const,
    ([current, scope, ready]) => {
      if (!current) return
      if (landedScope !== scope) {
        landedScope = scope
        resolvedScope = undefined
        current.landAtLatest()
      }
      if (!ready || resolvedScope === scope) return
      resolvedScope = scope
      const resume = props.resumeReadingPosition?.()
      if (resume) current.restore(resume)
      else current.landAtLatest()
    }
  )

  createEffect(
    () => [props.onController, controller()] as const,
    ([notify, current]) => {
      notify?.(current)
    }
  )
  createEffect(
    () => [props.onAtTopChange, controller()?.atTop() ?? true] as const,
    ([notify, atTop]) => {
      notify?.(atTop)
    }
  )
  onCleanup(() => {
    props.onController?.(null)
    props.onAtTopChange?.(false)
  })

  const showJump = () => {
    const current = controller()
    return (
      !!current &&
      !props.jumpHidden &&
      current.hasOverflow() &&
      !current.atBottom()
    )
  }
  const jumpLabel = () =>
    props.isStreaming
      ? t(msg("Assistant is responding — jump to latest"))
      : t(msg("Jump to latest"))
  const activateJump = () => {
    triggerHaptic(HapticPattern.Light)
    controller()?.jumpToLatest()
  }

  // Mobile scroll selection fix (#549): a vertical drag that starts on
  // selected text clears the selection instead of extending it.
  onSettled(() => {
    const el = scrollerRef
    let startY = 0
    let startX = 0
    let cleared = false
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      startY = e.touches[0].clientY
      startX = e.touches[0].clientX
      cleared = false
    }
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || cleared) return
      const dy = Math.abs(e.touches[0].clientY - startY)
      const dx = Math.abs(e.touches[0].clientX - startX)
      if (dy > 8 && dy > dx) {
        const selection = window.getSelection()
        if (selection && selection.toString().length > 0)
          selection.removeAllRanges()
        cleared = true
      }
    }
    el.addEventListener("touchstart", onTouchStart, { passive: true })
    el.addEventListener("touchmove", onTouchMove, { passive: true })
    return () => {
      el.removeEventListener("touchstart", onTouchStart)
      el.removeEventListener("touchmove", onTouchMove)
    }
  })

  return (
    <div
      class={cn("chat-scroller", props.class)}
      style={props.style}
      role={props.role}
      aria-label={props["aria-label"]}
      // role="log" carries an implicit aria-live="polite"; marking it busy
      // while streaming makes assistive tech present the completed response
      // once instead of token by token.
      aria-busy={props.isStreaming ? "true" : undefined}
    >
      <div
        ref={scrollerRef}
        class={props.scrollViewClassName || "custom-scroll-view"}
        data-chat-scroller=""
      >
        <div
          ref={topSentinelRef}
          class="chat-scroll-sentinel"
          data-chat-scroll-sentinel="top"
          aria-hidden="true"
        />
        {props.children}
        <div
          ref={bottomSentinelRef}
          class="chat-scroll-sentinel"
          data-chat-scroll-sentinel="bottom"
          aria-hidden="true"
        />
      </div>

      {props.overlay?.({
        container: () => scrollerRef,
        scrollToOffset: (top) => controller()?.scrollToOffset(top),
        scrollToLatest: activateJump,
      })}

      <Show when={showJump()}>
        <button
          type="button"
          class={cn(
            "chat-jump-latest",
            props.isStreaming && "chat-jump-latest--streaming"
          )}
          data-testid="chat-jump-to-latest"
          aria-label={jumpLabel()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            activateJump()
          }}
        >
          <ChevronDown size={16} aria-hidden="true" />
          <span>{t(msg("Jump to latest"))}</span>
        </button>
      </Show>
    </div>
  )
}

export default ChatScroller
