import { ReplyPreview } from "./ReplyPreview"
import { type Component, Show } from "solid-js"
import { Reply } from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"
import type { MessageReplyRole, ResolvedMessageReply } from "@/lib/messageReply"

export interface MessageReplyQuoteProps {
  reply: ResolvedMessageReply
  speakerLabel?: string
  onJump?: (target: { pairID: string; role: MessageReplyRole }) => void
}

const MessageReplyQuote: Component<MessageReplyQuoteProps> = (props) => {
  const t = useT()

  const resolvedSpeaker = () => {
    if (props.speakerLabel?.trim()) return props.speakerLabel.trim()
    return props.reply.role === "assistant" ? t(msg("Ditto")) : t(msg("You"))
  }

  return (
    <Show
      when={props.reply.available}
      fallback={
        <div
          class="message-reply-quote is-unavailable"
          data-testid="message-reply-quote-unavailable"
          data-reply-target-pair-id={props.reply.pairID}
          data-reply-target-role={props.reply.role}
        >
          <span class="message-reply-quote-header">
            <Reply size={12} aria-hidden="true" class="shrink-0 opacity-70" />
            <span class="message-reply-quote-unavailable-label">
              <T>Original message unavailable</T>
            </span>
          </span>
        </div>
      }
    >
      <button
        type="button"
        class="message-reply-quote"
        data-testid="message-reply-quote"
        data-reply-target-pair-id={props.reply.pairID}
        data-reply-target-role={props.reply.role}
        disabled={!props.onJump}
        aria-label={t(msg("Jump to replied message from {{speaker}}"), {
          speaker: resolvedSpeaker(),
        })}
        onClick={(event) => {
          event.stopPropagation()
          props.onJump?.({
            pairID: props.reply.pairID,
            role: props.reply.role,
          })
        }}
      >
        <span class="message-reply-quote-header">
          <Reply size={12} aria-hidden="true" class="shrink-0" />
          <span class="message-reply-quote-speaker">{resolvedSpeaker()}</span>
        </span>
        <Show when={props.reply.preview}>
          <span class="message-reply-quote-preview">
            <ReplyPreview
              text={props.reply.preview ?? ""}
              typed={props.reply.role === "user"}
            />
          </span>
        </Show>
      </button>
    </Show>
  )
}

export default MessageReplyQuote
