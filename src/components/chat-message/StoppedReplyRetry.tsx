import { createSignal, Show } from "solid-js"
import { RotateCcw } from "lucide-solid"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { msg, T, useT } from "@/i18n"
import { requestRetryReply } from "@/lib/retryReply"
import { readWholePrompt } from "@/lib/stoppedReply"
import { toast } from "@/lib/toast"
import type { Memory } from "@/types/memory"

const SENT = new Set(["started", "queued", "completed"])

/**
 * Under a reply the person stopped: send the same prompt again. The stopped
 * turn is saved and may hold text worth keeping, so it stays where it is and
 * the new reply arrives as the next turn.
 */
export default function StoppedReplyRetry(props: { message: Memory }) {
  const t = useT()
  const compose = useComposeContext()
  const isWritable = useSelectedKgWritable()
  const [retrying, setRetrying] = createSignal(false)
  // Signal writes land after the event, so a double press needs its own guard.
  let sending = false

  const release = () => {
    sending = false
    setRetrying(false)
  }

  const retry = async (fromKeyboard: boolean) => {
    if (sending) return
    sending = true
    setRetrying(true)
    let prompt: string
    try {
      prompt = await readWholePrompt(props.message)
    } catch {
      release()
      toast.error(t(msg("Couldn't load the whole message.")))
      return
    }
    const receipt = await requestRetryReply({ prompt })
    if (SENT.has(receipt.status)) {
      // The button leaves once the new turn is the latest. Keyboard focus
      // goes to the composer; a tap must not open the phone keyboard.
      if (fromKeyboard) compose.focusMainInput()
      return
    }
    release()
    if (receipt.status === "unavailable")
      toast.error(t(msg("Couldn't reach Ditto. Try again from the chat.")))
  }

  return (
    <Show when={isWritable()}>
      <div class="chat-reply-interrupted">
        <button
          type="button"
          class="chat-reply-interrupted__retry"
          aria-disabled={retrying() ? "true" : undefined}
          onClick={(event) => void retry(event.detail === 0)}
          aria-label={t(msg("Try this reply again"))}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <T>Try again</T>
        </button>
      </div>
    </Show>
  )
}
