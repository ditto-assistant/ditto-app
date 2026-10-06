import { useAskDitto } from "@/components/recipes/NextSteps"
import {
  useOptionalComposeContext,
  type ComposeSubmitReceipt,
} from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"

/**
 * Starts a guide (a workflow that runs as a conversation) from outside a
 * chat: opens the chat and sends the request to start it. A guide has no run
 * to start; the conversation is the run. When the composer already holds a
 * draft or Ditto is mid-reply, the request is left in the composer for the
 * person to send instead.
 */
export function useStartGuide(): (name: string) => void {
  const compose = useOptionalComposeContext()
  const ask = useAskDitto({ inChat: false })
  return (name) => {
    const prompt = startGuidePrompt(name)
    const idle =
      !!compose && !compose.message().trim() && !compose.isWaitingForResponse()
    if (!compose || !idle) {
      ask(prompt)
      return
    }
    requestMainAgent()
    compose.setMessage(prompt)
    void sendWhenReady(compose.handleSubmit)
  }
}

/** How long to wait for the chat's composer to mount after opening the chat. */
const COMPOSER_READY_TRIES = 20
const COMPOSER_READY_EVERY_MS = 100

/**
 * Sends once the chat's composer exists. Opening the chat from another
 * surface mounts it a moment later, and until then a submit is refused as
 * unavailable. If it never comes up, the request stays in the composer.
 */
async function sendWhenReady(
  submit: () => Promise<ComposeSubmitReceipt>
): Promise<void> {
  for (let i = 0; i < COMPOSER_READY_TRIES; i++) {
    const receipt = await submit()
    if (receipt.status !== "unavailable") return
    await new Promise((resolve) => setTimeout(resolve, COMPOSER_READY_EVERY_MS))
  }
}

/** What is sent to start a guide by name. Not translated: Ditto reads it. */
export const startGuidePrompt = (name: string): string =>
  `Start my guide "${name.trim()}".`
