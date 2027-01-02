import { flush } from "solid-js"
import { toast } from "@/lib/toast"
import {
  type ComposeSubmitReceipt,
  type ComposeSubmitStatus,
  useOptionalComposeContext,
} from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"

/**
 * Starts a guide (a workflow that runs as a conversation) from outside a
 * chat: opens the chat and sends the request to start it. A guide has no run
 * to start; the conversation is the run.
 *
 * An unsent message in the composer is the person's: it is left exactly as it
 * is, and they are told to send or clear it first. While Ditto is mid-reply
 * the request waits in the composer for them to send.
 */
export function useStartGuide(): (name: string) => void {
  const compose = useOptionalComposeContext()
  const t = useT()
  return (name) => {
    if (!compose) return
    const prompt = startGuidePrompt(name)
    requestMainAgent()
    // Read the draft of the chat that is now open, not of the one before it.
    flush()
    if (compose.message().trim()) {
      compose.focusMainInput()
      toast.info(
        t(msg("Send or clear your unsent message, then start the guide again."))
      )
      return
    }
    compose.setMessage(prompt)
    // Until this write lands, `message()` still reads as the empty box, and
    // the send below would take that for the person having changed it.
    flush()
    if (compose.isWaitingForResponse()) {
      compose.focusMainInput()
      return
    }
    const stillOurs = () => compose.message() === prompt
    void sendWhenReady(compose.handleSubmit, stillOurs).then((sent) => {
      // Not sent: the request waits in the box, so Enter should send it.
      if (!sent && stillOurs()) compose.focusMainInput()
    })
  }
}

/** How long to wait for the chat's composer to mount after opening the chat. */
const COMPOSER_READY_TRIES = 20
const COMPOSER_READY_EVERY_MS = 100
const TAKEN: ComposeSubmitStatus[] = ["started", "queued", "completed"]

/**
 * Sends once the chat's composer exists. Opening the chat from another
 * surface mounts it a moment later, and until then a submit is refused as
 * unavailable. If it never comes up, the request stays in the composer. A
 * submit sends whatever the composer holds, so once the person has changed
 * the request (`stillOurs` is false) it is theirs to send. Answers whether
 * the chat took the message.
 */
async function sendWhenReady(
  submit: () => Promise<ComposeSubmitReceipt>,
  stillOurs: () => boolean
): Promise<boolean> {
  for (let i = 0; i < COMPOSER_READY_TRIES; i++) {
    if (!stillOurs()) return false
    const receipt = await submit()
    if (receipt.status !== "unavailable") return TAKEN.includes(receipt.status)
    await new Promise((resolve) => setTimeout(resolve, COMPOSER_READY_EVERY_MS))
  }
  return false
}

/** What is sent to start a guide by name. Not translated: Ditto reads it. */
export const startGuidePrompt = (name: string): string =>
  `Start my guide "${name.trim()}".`
