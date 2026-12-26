import {
  type Accessor,
  createEffect,
  createSignal,
  Show,
  useContext,
} from "solid-js"
import PixelAvatar from "@/components/shell/PixelAvatar"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { activeChatEmote } from "@/lib/chatEmote"
import type { ChatProgressState } from "@/lib/chatProgress"
import { activityForProgress } from "./activityFor"
import { TypingPixelLookContext } from "./PixelTyping"
import { isSelectedReply } from "./selectedReply"
import "./ReplyPixel.css"

/** The size Pixel's props are designed to be read at. */
const SIZE = 40
/** How long Pixel keeps the mood a reply ended on before it settles. */
const MOOD_HOLD_MS = 7500

/**
 * Whether the usual place of a reply's Pixel, beside the reply's name, is on
 * screen. When a long reply has pushed it out of view, Pixel stands beside the
 * buttons under the reply instead, or just under the reply on a phone, which
 * has no buttons there. Any other narrow screen has no room for it beside the
 * buttons, so on those Pixel always stays by the name.
 */
export function createPixelPlace(onPhone?: Accessor<boolean>): {
  onSlot: (element: HTMLElement) => void
  nameInView: Accessor<boolean>
} {
  const [slot, setSlot] = createSignal<HTMLElement>()
  const narrow = useMediaQuery("(max-width: 767px)")
  const [seen, setSeen] = createSignal(true)
  createEffect(slot, (element) => {
    if (!element || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (entry) setSeen(entry.intersectionRatio >= 0.5)
      },
      { threshold: 0.5 }
    )
    observer.observe(element)
    return () => observer.disconnect()
  })
  return {
    onSlot: (element) => setSlot(element),
    nameInView: () => (narrow() && !onPhone?.()) || seen(),
  }
}

/**
 * The profile picture beside a reply from Ditto or an agent. While the reply
 * is on its way it is also the typing indicator: Pixel acts out what is being
 * done, holds up a question sign while the person has something to decide, and
 * then rests beside the finished reply, its face following the feeling of what
 * the person is typing next. Only the newest reply and the
 * selected one have Pixel; the others keep its place free, so nothing moves
 * when it comes or goes. Decorative; the name, the status
 * and the cards next to it say the same in words.
 */
export default function ReplyPixel(props: {
  /** The agent that wrote the reply, when it isn't the chat's own. */
  agentId?: string
  /** Gives each reply its own pose. */
  replyId?: string
  /** The newest reply in the chat. */
  latest?: boolean
  graphId?: string
  sessionId?: string
  streaming?: boolean
  /** Some of the answer is already on screen. */
  written?: boolean
  progress?: ChatProgressState
  /** Something in the reply needs an answer or approval first. */
  waiting?: boolean
  /** Pixel is at the other end of the reply. */
  away?: boolean
  onSlot?: (element: HTMLElement) => void
}) {
  const lookFor = useContext(TypingPixelLookContext)
  const look = () => lookFor(props.agentId)
  // A reply seen arriving keeps the mood it ended on for a moment.
  const [moody, setMoody] = createSignal(false)
  createEffect(
    () => !!props.streaming,
    (streaming, before) => {
      if (streaming) setMoody(true)
      else if (before) {
        const timer = setTimeout(() => setMoody(false), MOOD_HOLD_MS)
        return () => clearTimeout(timer)
      }
    }
  )
  const mood = () => {
    const emote = activeChatEmote(props.graphId, props.sessionId)
    if (emote?.phase === "draft")
      return props.latest && !props.streaming ? emote.mood : undefined
    // The mood belongs to the thread, so an older reply must not borrow it.
    return props.latest && moody() ? emote?.mood : undefined
  }
  const activity = () => {
    if (props.waiting) return "question"
    if (!props.streaming) return undefined
    const { progress } = props
    if (props.written && !progress?.resumedAfterContent) return "writing"
    return activityForProgress(progress)
  }
  const shown = () =>
    !props.away &&
    (props.latest ||
      props.streaming ||
      (!!props.replyId && isSelectedReply(props.replyId)))
  return (
    <span
      ref={(element) => props.onSlot?.(element)}
      class={["reply-pixel", { "is-empty": !shown() }]}
      data-testid="reply-pixel"
      data-activity={activity()}
      aria-hidden="true"
    >
      <Show when={shown()}>
        <PixelAvatar
          id={props.agentId ?? props.sessionId ?? "main"}
          size={SIZE}
          pixelLook={look()}
          hideProp
          active={props.latest || props.streaming}
          pose={props.replyId ?? ""}
          working={props.streaming || props.waiting}
          activity={activity()}
          mood={mood()}
        />
      </Show>
    </span>
  )
}
