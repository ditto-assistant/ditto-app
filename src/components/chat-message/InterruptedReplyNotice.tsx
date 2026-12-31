import { createSignal, Show } from "solid-js"
import { CircleAlert, RotateCcw } from "lucide-solid"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { msg, T, useT } from "@/i18n"
import { getMemoryText } from "@/lib/memory-utils"
import { requestRetryReply } from "@/lib/retryReply"
import type { Memory } from "@/types/memory"

/**
 * Under a reply that failed part-way: what happened, and one way forward.
 * Retry drops the partial answer and sends the same prompt again, so the
 * conversation never keeps two copies of the turn.
 */
export default function InterruptedReplyNotice(props: { message: Memory }) {
  const t = useT()
  const { removeInterruptedMessage } = useConversationHistory()
  const [retrying, setRetrying] = createSignal(false)
  const prompt = () => getMemoryText(props.message).prompt.trim()

  const retry = async () => {
    const text = prompt()
    if (!text || retrying()) return
    setRetrying(true)
    // The resend draws a fresh prompt row in the same place; this turn goes
    // with it, so the reader never sees the prompt twice. A resend that is held
    // back draws none, and this one stays.
    const id = props.message.id
    await requestRetryReply({
      prompt: text,
      onSending: () => removeInterruptedMessage(id),
    })
    setRetrying(false)
  }

  return (
    <div class="chat-reply-interrupted" role="status">
      <CircleAlert size={16} aria-hidden="true" />
      <span>
        <Show
          when={getMemoryText(props.message).response.trim()}
          fallback={<T>Ditto couldn’t reply.</T>}
        >
          <T>The reply was cut off.</T>
        </Show>
      </span>
      <Show when={prompt()}>
        <button
          type="button"
          class="chat-reply-interrupted__retry"
          disabled={retrying()}
          onClick={() => void retry()}
          aria-label={t(msg("Try this reply again"))}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <T>Try again</T>
        </button>
      </Show>
    </div>
  )
}
